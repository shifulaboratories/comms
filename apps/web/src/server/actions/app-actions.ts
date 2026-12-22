'use server';

import { auditLogs, conversations, eq } from '@comms/db';
import type {
  ActionPlacement,
  ActionResult as AppActionResult,
  PluginActionDefinition,
} from '@comms/plugin-sdk';
import { listActions, runPluginAction } from '@comms/plugins';
import { db } from '@/server/db';
import { requireDbUser, requireWriter } from '@/lib/session';
import { sendMessage } from '@/server/actions/inbox';

/**
 * App actions: buttons that installed apps add to the composer and the
 * conversation sidebar ("Send payment link", "Create deal"). Nothing shows
 * unless an enabled app declares the `actions` capability.
 *
 * An action never texts a customer by itself. Text it returns goes into the
 * composer for a person to read and send; a note it returns is internal.
 */

export interface AppActionView {
  installationId: string;
  appName: string;
  domain: string | null;
  iconUrl: string | null;
  action: PluginActionDefinition;
}

export async function listAppActions(placement?: ActionPlacement): Promise<AppActionView[]> {
  await requireDbUser();
  try {
    const all = await listActions(placement);
    return all.map((a) => ({
      installationId: a.installationId,
      appName: a.appName,
      domain: a.domain,
      iconUrl: a.iconUrl,
      action: a.action,
    }));
  } catch {
    return [];
  }
}

export type RunAppActionResult =
  | { ok: true; result: AppActionResult; noteAdded: boolean }
  | { ok: false; error: string };

export async function runAppAction(input: {
  installationId: string;
  actionId: string;
  conversationId: string;
  values: Record<string, unknown>;
}): Promise<RunAppActionResult> {
  const me = await requireWriter();
  const conv = await db.query.conversations.findFirst({
    where: eq(conversations.id, input.conversationId),
    columns: { id: true, contactId: true },
  });
  if (!conv) return { ok: false, error: 'Conversation not found.' };

  const outcome = await runPluginAction({
    installationId: input.installationId,
    actionId: input.actionId,
    contactId: conv.contactId,
    conversationId: conv.id,
    values: input.values ?? {},
    user: { id: me.id, name: me.name ?? null, email: me.email },
  });
  await db
    .insert(auditLogs)
    .values({
      actorUserId: me.id,
      action: 'app.action',
      entityType: 'app',
      entityId: input.installationId,
      metadata: { actionId: input.actionId, conversationId: conv.id, ok: outcome.ok },
    })
    .catch(() => {});
  if (!outcome.ok) return outcome;

  let noteAdded = false;
  if (outcome.result.note) {
    const r = await sendMessage({
      conversationId: conv.id,
      body: `${outcome.appName} · ${outcome.actionLabel}\n${outcome.result.note}`,
      isPrivateNote: true,
    });
    noteAdded = r.ok;
  }
  return { ok: true, result: outcome.result, noteAdded };
}
