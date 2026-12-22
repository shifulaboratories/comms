import { generateInstanceKeys, type InstanceKeys, type RelayInfo } from '@comms/connect';
import { decryptSecret, encryptSecret, loadConfig } from '@comms/core';
import { appSettings, eq, getDb } from '@comms/db';
import { relayRequest } from './relay-client.js';

const KEY = 'comms_connect';

interface StoredRelay {
  relayUrl: string;
  instanceId: string;
  publicKey: string;
  /** AES-GCM encrypted: `{ token, privateKey }`. */
  secretsEncrypted: string;
}

export interface Relay {
  url: string;
  instanceId: string;
  token: string;
  keys: InstanceKeys;
}

/** The relay this Comms signed up with, or null: Comms Connect is off unless an admin turns it on. */
export async function getRelay(): Promise<Relay | null> {
  const [row] = await getDb().select().from(appSettings).where(eq(appSettings.key, KEY)).limit(1);
  const v = row?.value as StoredRelay | undefined;
  if (!v?.relayUrl) return null;
  try {
    const s = JSON.parse(decryptSecret(v.secretsEncrypted, loadConfig().appSecret)) as {
      token: string;
      privateKey: string;
    };
    return {
      url: v.relayUrl,
      instanceId: v.instanceId,
      token: s.token,
      keys: { publicKey: v.publicKey, privateKey: s.privateKey },
    };
  } catch {
    return null; // APP_SECRET changed: sign up again
  }
}

export async function enableRelay(input: {
  url: string;
  accessCode?: string;
}): Promise<{ ok: true; info: RelayInfo } | { ok: false; error: string }> {
  let url: URL;
  try {
    const raw = input.url.trim();
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, error: 'Enter the relay’s address, like https://connect.example.com.' };
  }
  const relayUrl = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  const keys = generateInstanceKeys();
  try {
    const { instanceId, token } = await relayRequest<{ instanceId: string; token: string }>(
      { url: relayUrl },
      'POST',
      '/v1/instances',
      { publicKey: keys.publicKey, accessCode: input.accessCode?.trim() || undefined },
    );
    const info = await relayRequest<RelayInfo>({ url: relayUrl, token }, 'GET', '/v1/me');
    const value: StoredRelay = {
      relayUrl,
      instanceId,
      publicKey: keys.publicKey,
      secretsEncrypted: encryptSecret(
        JSON.stringify({ token, privateKey: keys.privateKey }),
        loadConfig().appSecret,
      ),
    };
    await getDb()
      .insert(appSettings)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value } });
    return { ok: true, info };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Sign off from the relay. It forgets this Comms and anything still waiting there. */
export async function disableRelay(): Promise<void> {
  const relay = await getRelay();
  if (relay) await relayRequest(relay, 'DELETE', '/v1/me').catch(() => {});
  await getDb().delete(appSettings).where(eq(appSettings.key, KEY));
}
