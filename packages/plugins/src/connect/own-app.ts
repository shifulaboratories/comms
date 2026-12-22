import {
  putHubSpotChannel,
  safeEqual,
  VENDORS,
  type RelayProvider,
  type VendorApp,
} from '@comms/connect';
import { decryptSecret, encryptSecret, loadConfig, randomToken } from '@comms/core';
import { appSettings, connectConnections, eq, getDb } from '@comms/db';
import { markDisconnected, syncHubSpotApp } from './store.js';
import { PROVIDER_NAME, type ConnectSettings } from './types.js';

/**
 * The GoHighLevel or HubSpot developer app whoever runs this Comms made for
 * it. With one, Comms signs in and gets its webhooks directly, and no relay is
 * involved.
 */

const settingKey = (p: RelayProvider) => `connect_app_${p}`;

interface Stored {
  clientId: string;
  /** AES-GCM encrypted: `{ clientSecret, webhookKey }`. */
  secretsEncrypted: string;
  /** HubSpot: the custom channel registered for this app, and the address it posts to. */
  channelId?: string;
  channelBase?: string;
}

export interface OwnApp extends VendorApp {
  /**
   * Part of the webhook address we give HubSpot. Knowing it is what proves a
   * post came from there, the way Slack's incoming webhook URLs work.
   */
  webhookKey: string;
  channelId?: string;
  channelBase?: string;
}

async function read(p: RelayProvider): Promise<Stored | null> {
  const [row] = await getDb()
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, settingKey(p)))
    .limit(1);
  return (row?.value as Stored | undefined) ?? null;
}

async function write(p: RelayProvider, value: Stored): Promise<void> {
  await getDb()
    .insert(appSettings)
    .values({ key: settingKey(p), value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value } });
}

export async function getOwnApp(p: RelayProvider): Promise<OwnApp | null> {
  const v = await read(p);
  if (!v) return null;
  try {
    const s = JSON.parse(decryptSecret(v.secretsEncrypted, loadConfig().appSecret)) as {
      clientSecret: string;
      webhookKey: string;
    };
    return {
      ...VENDORS[p],
      ...s,
      clientId: v.clientId,
      channelId: v.channelId,
      channelBase: v.channelBase,
    };
  } catch {
    return null; // APP_SECRET changed: enter it again
  }
}

/** Accounts signed in through this app can't be renewed without it. */
async function signOut(p: RelayProvider, reason: string): Promise<void> {
  const rows = await getDb()
    .select()
    .from(connectConnections)
    .where(eq(connectConnections.provider, p));
  for (const r of rows)
    if ((r.settings as ConnectSettings).via === 'app') await markDisconnected(r.id, reason);
  if (p === 'hubspot') await syncHubSpotApp();
}

export async function saveOwnApp(
  p: RelayProvider,
  input: { clientId: string; clientSecret: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const prev = await getOwnApp(p);
  const clientId = input.clientId.trim();
  const same = prev?.clientId === clientId;
  // Blank means "keep what's stored": the browser never sees the old value.
  const clientSecret = input.clientSecret.trim() || (same ? prev.clientSecret : '');
  if (!clientId || !clientSecret)
    return { ok: false, error: 'Enter the client ID and client secret.' };
  if (prev && !same)
    await signOut(p, `The ${PROVIDER_NAME[p]} app was replaced. Connect the account again.`);
  await write(p, {
    clientId,
    secretsEncrypted: encryptSecret(
      JSON.stringify({ clientSecret, webhookKey: prev?.webhookKey ?? randomToken(24) }),
      loadConfig().appSecret,
    ),
    // A channel belongs to the app it was registered for.
    ...(same ? { channelId: prev.channelId, channelBase: prev.channelBase } : {}),
  });
  return { ok: true };
}

export async function removeOwnApp(p: RelayProvider): Promise<void> {
  await signOut(p, `The ${PROVIDER_NAME[p]} app was removed from Comms.`);
  await getDb()
    .delete(appSettings)
    .where(eq(appSettings.key, settingKey(p)));
}

/** Register the HubSpot app's channel, or tell HubSpot this Comms has moved. */
export async function setUpHubSpotChannel(
  input: { appId: string; developerKey: string },
  baseUrl: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [stored, app] = await Promise.all([read('hubspot'), getOwnApp('hubspot')]);
  if (!stored || !app) return { ok: false, error: 'Save your HubSpot app first.' };
  const appId = input.appId.trim();
  const developerKey = input.developerKey.trim();
  if (!/^\d+$/.test(appId) || !developerKey)
    return { ok: false, error: 'Enter the app ID, which is a number, and the developer API key.' };
  if (!baseUrl.startsWith('https://'))
    return { ok: false, error: 'HubSpot can only reach Comms at an https address.' };
  const channelId = await putHubSpotChannel({
    appId,
    developerKey,
    channelId: stored.channelId,
    webhookUrl: `${baseUrl}/api/connect/hubspot/${app.webhookKey}`,
    connectUrl: `${baseUrl}/settings/admin?tab=apps`,
  });
  await write('hubspot', { ...stored, channelId, channelBase: baseUrl });
  return { ok: true };
}

export async function isHubSpotWebhookKey(key: string): Promise<boolean> {
  const app = await getOwnApp('hubspot');
  return Boolean(app && safeEqual(app.webhookKey, key));
}
