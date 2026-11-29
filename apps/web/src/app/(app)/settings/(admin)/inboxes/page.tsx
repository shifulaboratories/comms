import { requirePermissionPage } from '@/lib/session';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { listInboxes } from '@/server/queries';
import { Button } from '@/components/ui/button';
import { ConnectBlueBubbles } from '@/components/settings/connect-bluebubbles';
import { InboxActions } from '@/components/settings/inbox-actions';
import { getInboxSummary } from '@/server/actions/inboxes';
import { ConnectionCard, type ContactSyncSummary } from '@/components/settings/connection-card';
import { getSetting } from '@/server/settings';
import { InboxSettings } from '@/components/settings/inbox-settings';
import { BridgedAccountCard, BridgedChannelsIntro } from '@/components/settings/bridged-accounts';
import { FailoverSettings } from '@/components/settings/failover-settings';
import { connectionAddressKey } from '@comms/core';

export const dynamic = 'force-dynamic';

export default async function InboxesSettingsPage() {
  await requirePermissionPage('inboxes.manage');
  const inboxes = await listInboxes();
  // Written by the worker at the end of every contact sync.
  const lastContactSync = await getSetting<ContactSyncSummary>('contact_sync_last_result');

  // Per-inbox history counts, so a delete can warn about exactly what it costs.
  const summaries = await Promise.all(inboxes.map((i) => getInboxSummary(i.id)));
  // iMessage (BlueBubbles) Macs: the ones failover orders and switches between.
  const imessageOf = (inbox: (typeof inboxes)[number]) =>
    inbox.connections.filter((c) => c.provider !== 'matrix');
  const counts = Object.fromEntries(
    summaries.filter((s): s is NonNullable<typeof s> => Boolean(s)).map((s) => [s.id, s]),
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Inboxes & Channels</h2>
          <p className="text-muted-foreground text-sm">
            Connect one or more iMessage numbers. Each number becomes its own channel you can filter
            by in the inbox. Add a backup Mac to an inbox and replies keep flowing when one goes
            offline.
          </p>
        </div>
        <Button asChild>
          <Link href="/settings/inboxes/setup">
            <Plus className="h-4 w-4" />
            {inboxes.length > 0 ? 'Connect another number' : 'Connect iMessage'}
          </Link>
        </Button>
      </div>

      {inboxes.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="text-[15px] font-medium">No numbers connected yet</p>
          <p className="text-muted-foreground mx-auto mt-1 max-w-md text-sm leading-relaxed">
            Comms connects to iMessage through a Mac you leave running. Our step-by-step guide walks
            you through it — no technical experience needed, about fifteen minutes.
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <Button asChild>
              <Link href="/settings/inboxes/setup">Start the guided setup</Link>
            </Button>
            <ConnectBlueBubbles hasExisting={false} />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {inboxes.map((inbox) => (
            <div key={inbox.id} className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{inbox.name}</h3>
                {inbox.isDefault && (
                  <span className="bg-secondary text-muted-foreground rounded-full px-2 py-0.5 text-xs">
                    Default
                  </span>
                )}
                {inbox.connections.length === 0 && (
                  <span className="bg-warning-muted text-warning rounded-full px-2 py-0.5 text-xs font-medium">
                    Not connected
                  </span>
                )}
                <span className="text-muted-foreground text-xs">
                  {counts[inbox.id]?.conversationCount ?? 0} conversation
                  {(counts[inbox.id]?.conversationCount ?? 0) === 1 ? '' : 's'}
                </span>
                <div className="ml-auto">
                  <InboxActions
                    inbox={{
                      id: inbox.id,
                      name: inbox.name,
                      conversationCount: counts[inbox.id]?.conversationCount ?? 0,
                      messageCount: counts[inbox.id]?.messageCount ?? 0,
                      hasConnection: inbox.connections.length > 0,
                    }}
                    otherInboxes={inboxes
                      .filter((o) => o.id !== inbox.id)
                      .map((o) => ({ id: o.id, name: o.name }))}
                  />
                </div>
              </div>
              <InboxSettings inboxId={inbox.id} settings={inbox.settings} />
              {inbox.connections.length === 0 ? (
                <div className="border-warning/40 bg-warning-muted/40 rounded-xl border border-dashed p-3.5 text-sm">
                  <p className="font-medium">This inbox has no channel connected.</p>
                  <p className="text-muted-foreground mt-1 text-[13px] leading-relaxed">
                    It usually means the connection was removed. If this is a leftover duplicate,
                    use <strong>Merge into…</strong> to move its conversations into your live inbox,
                    or <strong>Delete inbox</strong> if it&apos;s empty.
                  </p>
                </div>
              ) : (
                <>
                  {inbox.connections
                    .filter((c) => c.provider === 'matrix')
                    .map((c) => (
                      <BridgedAccountCard
                        key={c.id}
                        connection={{
                          id: c.id,
                          serverUrl: c.serverUrl,
                          status: c.status,
                          userId: c.capabilities?.userId ?? null,
                          lastError: c.lastError,
                          lastSyncedAt: c.lastSyncedAt,
                          enabledNetworks: c.settings?.enabledNetworks ?? [],
                          detectedNetworks: c.capabilities?.detectedNetworks ?? [],
                        }}
                      />
                    ))}
                  {imessageOf(inbox)
                    .sort((a, b) => a.priority - b.priority || +a.createdAt - +b.createdAt)
                    .map((c, i) => (
                      <ConnectionCard
                        key={c.id}
                        failover={imessageOf(inbox).length > 1 ? { isPrimary: i === 0 } : undefined}
                        connection={{
                          id: c.id,
                          serverUrl: c.serverUrl,
                          status: c.status,
                          privateApi: Boolean(c.capabilities?.privateApi),
                          serverVersion: c.capabilities?.serverVersion,
                          lastError: c.lastError,
                          webhookRegistered: Boolean(c.providerWebhookId),
                          label: c.label,
                          address: c.address,
                          paused: c.paused,
                          downSince: c.downSince?.toISOString() ?? null,
                        }}
                        lastContactSync={lastContactSync ?? null}
                      />
                    ))}
                </>
              )}
              {imessageOf(inbox).length > 0 && (
                <FailoverSettings
                  inbox={{ id: inbox.id, name: inbox.name }}
                  connectionCount={imessageOf(inbox).length}
                  hasMultipleNumbers={
                    // Unknown addresses count as distinct: better to offer the
                    // switch than to hide it when we can't tell.
                    new Set(imessageOf(inbox).map((c) => connectionAddressKey(c.address) ?? c.id))
                      .size > 1
                  }
                  failoverAcrossNumbers={Boolean(inbox.settings?.failoverAcrossNumbers)}
                  hasAlertWebhook={Boolean(inbox.settings?.alertWebhookUrlEncrypted)}
                />
              )}
            </div>
          ))}
        </div>
      )}

      <BridgedChannelsIntro />
    </div>
  );
}
