'use server';

import { revalidatePath } from 'next/cache';
import { auditLogs } from '@comms/db';
import {
  COMMS_EVENT_TYPES,
  type CommsEvent,
  type CommsEventType,
  type PluginManifest,
} from '@comms/plugin-sdk';
import {
  busyTimes,
  cancelReminder,
  codeCatalog,
  connectAppWebhooks,
  createHookSubscription,
  createWebhookEndpoint,
  deleteHookSubscription,
  listHookSubscriptions,
  sampleEvents,
  crmLinksForContact,
  deleteWebhookEndpoint,
  disconnectAppWebhooks,
  getLoaded,
  installPlugin,
  listInstallations,
  listWebhookEndpoints,
  lookupContact,
  publicSettings,
  pullAllCrms,
  pushContactToCrms,
  recentDeliveries,
  refreshRemoteManifest,
  rotateWebhookSecret,
  sendTestWebhook,
  setPluginEnabled,
  uninstallPlugin,
  updatePluginSettings,
  updateWebhookEndpoint,
  webhookStatus,
  type AppLookup,
  type BusyTimes,
  type WebhookEndpointView,
  type WebhookStatus,
} from '@comms/plugins';
import { db } from '@/server/db';
import {
  assertMayMessageCustomers,
  requireDbUser,
  requirePermission,
  requirePermissionForRead,
  requireWriter,
} from '@/lib/session';

/**
 * Apps (plugins) and webhooks. Everything here is opt-in: nothing is
 * installed until an admin installs it, and the conversation sidebar only
 * shows an Apps section when a lookup app is enabled.
 */

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function fail(err: unknown): { ok: false; error: string } {
  return { ok: false, error: err instanceof Error ? err.message : String(err) };
}

async function audit(
  userId: string,
  action: string,
  entityId: string | null,
  metadata: Record<string, unknown> = {},
) {
  await db
    .insert(auditLogs)
    .values({ actorUserId: userId, action, entityType: 'app', entityId, metadata })
    .catch(() => {});
}

function revalidate() {
  revalidatePath('/settings/admin');
  revalidatePath('/settings/api');
}

export interface AppCatalogItem {
  manifest: PluginManifest;
  source: 'builtin' | 'package' | 'remote';
  installation: {
    id: string;
    enabled: boolean;
    values: Record<string, unknown>;
    secretsSet: string[];
    manifestUrl: string | null;
    lastError: string | null;
    lastErrorAt: string | null;
    lastSyncAt: string | null;
    /** Null for apps that don't take webhooks, or have them off. */
    webhook: WebhookStatus | null;
  } | null;
}

/** The Apps tab: every installable app, with its installation if there is one. */
export async function listApps(): Promise<AppCatalogItem[]> {
  await requirePermissionForRead('system.admin');
  const [catalog, installs] = await Promise.all([codeCatalog(), listInstallations()]);
  const byId = new Map(installs.map((i) => [i.pluginId, i]));
  const hooks = new Map(
    await Promise.all(installs.map(async (i) => [i.id, await webhookStatus(i.id)] as const)),
  );
  const view = (i: (typeof installs)[number]) => {
    const s = publicSettings(i);
    return {
      id: i.id,
      enabled: i.enabled,
      values: s.values,
      secretsSet: s.secretsSet,
      manifestUrl: i.manifestUrl,
      lastError: i.lastError,
      lastErrorAt: i.lastErrorAt?.toISOString() ?? null,
      lastSyncAt: i.lastSyncAt?.toISOString() ?? null,
      webhook: hooks.get(i.id) ?? null,
    };
  };
  const items: AppCatalogItem[] = catalog.map((c) => {
    const inst = byId.get(c.manifest.id);
    return { manifest: c.manifest, source: c.source, installation: inst ? view(inst) : null };
  });
  for (const i of installs) {
    if (i.source === 'remote') {
      items.push({
        manifest: i.manifest as unknown as PluginManifest,
        source: 'remote',
        installation: view(i),
      });
    }
  }
  return items;
}

/** Turning reminders on lets an app text customers by itself. */
function guardReminders(settings: Record<string, unknown>) {
  if (settings.remindBefore && settings.remindBefore !== 'off') assertMayMessageCustomers();
}

export async function installApp(input: {
  pluginId?: string;
  manifestUrl?: string;
  settings: Record<string, unknown>;
}): Promise<ActionResult<{ installationId: string; signingSecret?: string }>> {
  const me = await requirePermission('system.admin');
  try {
    guardReminders(input.settings);
    const res = input.manifestUrl
      ? await installPlugin(
          { manifestUrl: input.manifestUrl.trim(), settings: input.settings },
          me.id,
        )
      : await installPlugin({ pluginId: input.pluginId ?? '', settings: input.settings }, me.id);
    if (!res.ok) return res;
    await connectAppWebhooks(res.installation.id);
    await audit(me.id, 'app.install', res.installation.id, { pluginId: res.installation.pluginId });
    revalidate();
    return { ok: true, installationId: res.installation.id, signingSecret: res.signingSecret };
  } catch (err) {
    return fail(err);
  }
}

export async function saveAppSettings(
  installationId: string,
  settings: Record<string, unknown>,
): Promise<ActionResult> {
  const me = await requirePermission('system.admin');
  guardReminders(settings);
  const res = await updatePluginSettings(installationId, settings);
  if (res.ok) {
    await connectAppWebhooks(installationId);
    await audit(me.id, 'app.configure', installationId);
    revalidate();
  }
  return res;
}

export async function setAppEnabled(
  installationId: string,
  enabled: boolean,
): Promise<ActionResult> {
  const me = await requirePermission('system.admin');
  try {
    await setPluginEnabled(installationId, enabled);
    if (enabled) await connectAppWebhooks(installationId);
    else {
      await disconnectAppWebhooks(installationId);
      await cancelReminder(installationId);
    }
    await audit(me.id, enabled ? 'app.enable' : 'app.disable', installationId);
    revalidate();
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function uninstallApp(installationId: string): Promise<ActionResult> {
  const me = await requirePermission('system.admin');
  try {
    await disconnectAppWebhooks(installationId);
    await cancelReminder(installationId);
    await uninstallPlugin(installationId);
    await audit(me.id, 'app.uninstall', installationId);
    revalidate();
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function testApp(installationId: string): Promise<ActionResult<{ message: string }>> {
  await requirePermission('system.admin');
  const l = await getLoaded(installationId);
  if (!l) return { ok: false, error: 'This app is not installed or its code is missing.' };
  try {
    const r = l.plugin.test
      ? await l.plugin.test(l.ctx)
      : { ok: true, message: 'This app has no connection test.' };
    return r.ok
      ? { ok: true, message: r.message ?? 'Connected.' }
      : { ok: false, error: r.message ?? 'Test failed.' };
  } catch (err) {
    return fail(err);
  }
}

export async function syncAppNow(installationId: string): Promise<ActionResult> {
  await requirePermission('system.admin');
  try {
    await pullAllCrms(installationId);
    revalidate();
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function refreshRemoteApp(installationId: string): Promise<ActionResult> {
  await requirePermission('system.admin');
  const r = await refreshRemoteManifest(installationId);
  if (r.ok) revalidate();
  return r;
}

// ---- Conversation sidebar -----------------------------------------------------

export interface ContactAppsData {
  lookups: AppLookup[];
  links: { pluginId: string; externalId: string; url: string | null }[];
}

/** Cards for the person in the sidebar. Empty (and cheap) when no app is installed. */
export async function getContactApps(
  contactId: string,
  opts: { fresh?: boolean; conversationId?: string | null } = {},
): Promise<ContactAppsData> {
  await requireDbUser();
  const [lookups, links] = await Promise.all([
    lookupContact(contactId, opts).catch(() => [] as AppLookup[]),
    crmLinksForContact(contactId).catch(() => []),
  ]);
  return {
    lookups,
    links: links.map((l) => ({ pluginId: l.pluginId, externalId: l.externalId, url: l.url })),
  };
}

/** When the team is already booked, for "Offer times". */
export async function getBusyTimes(from: string, to: string): Promise<BusyTimes> {
  const me = await requireDbUser();
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!(end > start) || end - start > 31 * 24 * 3600_000) {
    return { connected: false, busy: [], error: 'Pick a range of up to a month.' };
  }
  const res = await busyTimes({
    from: new Date(start).toISOString(),
    to: new Date(end).toISOString(),
    userEmail: me.email ?? null,
  });
  return res;
}

/** "Add to CRM" from the sidebar. */
export async function pushContactToCrm(
  contactId: string,
): Promise<ActionResult<{ results: Awaited<ReturnType<typeof pushContactToCrms>> }>> {
  await requireWriter();
  try {
    return { ok: true, results: await pushContactToCrms(contactId) };
  } catch (err) {
    return fail(err);
  }
}

// ---- Webhooks -------------------------------------------------------------------

export async function listWebhooks(): Promise<WebhookEndpointView[]> {
  await requirePermissionForRead('system.admin');
  return listWebhookEndpoints();
}

export async function createWebhook(input: {
  url: string;
  events: string[];
  description?: string;
}): Promise<ActionResult<{ endpoint: WebhookEndpointView; secret: string }>> {
  const me = await requirePermission('system.admin');
  const res = await createWebhookEndpoint(input, me.id);
  if (res.ok) {
    await audit(me.id, 'webhook.create', res.endpoint.id, { url: res.endpoint.url });
    revalidate();
  }
  return res;
}

export async function updateWebhook(
  id: string,
  input: { url?: string; events?: string[]; description?: string | null; enabled?: boolean },
): Promise<ActionResult<{ endpoint: WebhookEndpointView }>> {
  const me = await requirePermission('system.admin');
  const res = await updateWebhookEndpoint(id, input);
  if (res.ok) {
    await audit(me.id, 'webhook.update', id);
    revalidate();
  }
  return res;
}

export async function deleteWebhook(id: string): Promise<ActionResult> {
  const me = await requirePermission('system.admin');
  const ok = await deleteWebhookEndpoint(id);
  if (!ok) return { ok: false, error: 'No such endpoint.' };
  await audit(me.id, 'webhook.delete', id);
  revalidate();
  return { ok: true };
}

export async function rotateWebhook(id: string): Promise<ActionResult<{ secret: string }>> {
  const me = await requirePermission('system.admin');
  const secret = await rotateWebhookSecret(id);
  if (!secret) return { ok: false, error: 'No such endpoint.' };
  await audit(me.id, 'webhook.rotate', id);
  return { ok: true, secret };
}

export async function testWebhook(id: string): Promise<ActionResult<{ status: number | null }>> {
  await requirePermission('system.admin');
  const r = await sendTestWebhook(id);
  revalidate();
  return r.ok
    ? { ok: true, status: r.status }
    : { ok: false, error: r.error ?? `HTTP ${r.status}` };
}

export async function webhookDeliveries(id: string) {
  await requirePermissionForRead('system.admin');
  return recentDeliveries(id);
}

// ---- REST hooks (Zapier, Make, n8n) ------------------------------------------------
//
// Subscriptions an automation tool makes with an admin's API token. They are
// webhook endpoints underneath (same signing, retries and Settings list), tied
// to the token: revoking the token removes them.

export async function listHooks(ownerTokenId: string): Promise<WebhookEndpointView[]> {
  await requirePermissionForRead('system.admin');
  return listHookSubscriptions(ownerTokenId);
}

export async function subscribeHook(input: {
  url: string;
  events: string[];
  source?: string | null;
  ownerTokenId: string;
}): Promise<ActionResult<{ endpoint: WebhookEndpointView; secret: string }>> {
  // Read is enough: a subscription only receives data the admin could read.
  const me = await requirePermissionForRead('system.admin');
  const res = await createHookSubscription({ ...input, userId: me.id });
  if (res.ok) {
    await audit(me.id, 'hook.subscribe', res.endpoint.id, {
      url: res.endpoint.url,
      source: res.endpoint.source,
      events: res.endpoint.events,
    });
    revalidate();
  }
  return res;
}

export async function unsubscribeHook(id: string, ownerTokenId: string): Promise<ActionResult> {
  const me = await requirePermissionForRead('system.admin');
  const ok = await deleteHookSubscription(id, ownerTokenId);
  if (!ok) return { ok: false, error: 'No such subscription for this token.' };
  await audit(me.id, 'hook.unsubscribe', id);
  revalidate();
  return { ok: true };
}

export async function hookSamples(event: string): Promise<ActionResult<{ events: CommsEvent[] }>> {
  await requirePermissionForRead('system.admin');
  if (!(COMMS_EVENT_TYPES as readonly string[]).includes(event))
    return {
      ok: false,
      error: `Unknown event "${event}". Use one of: ${COMMS_EVENT_TYPES.join(', ')}.`,
    };
  return { ok: true, events: await sampleEvents(event as CommsEventType) };
}
