import 'server-only';
import { and, drafts, eq } from '@comms/db';
import { enqueueIntegration, getRedis, logger } from '@comms/core';
import {
  CHAT_JOB_OPTS,
  findChatThread,
  resolveChatPerson,
  type ChatActionName,
  type ExternalPerson,
  type LoadedPlugin,
  type ThreadRef,
} from '@comms/plugins';
import { db } from '@/server/db';
import { runAsUser, type ActingUser } from '@/lib/acting-user';
import { sendMessage, updateConversation } from '@/server/actions/inbox';
import { saveDraft, shareMyDraft } from '@/server/actions/drafts';

/**
 * Chat → Comms, shared by Slack and Teams: a reply in a mirrored thread, or a
 * button on its card, carried out as the Comms teammate who did it. Every
 * permission check, signature, STOP guard and undo window applies as if they
 * had typed it in Comms.
 */

const log = logger.child({ module: 'chat' });

export interface ChatSource {
  app: LoadedPlugin;
  thread: ThreadRef;
  externalUserId: string;
  fetchPerson: () => Promise<ExternalPerson>;
  /** Tell the person who acted something (only them, where the tool can). */
  tell: (text: string) => Promise<void>;
}

export interface ChatReply extends ChatSource {
  externalMessageId: string;
  text: string;
  hasFiles: boolean;
}

export interface ChatAction extends ChatSource {
  action: ChatActionName;
  /** For snooze. */
  minutes?: number;
}

const tellSafely = (s: ChatSource, text: string) =>
  s.tell(text).catch((err: Error) => log.warn({ err: err.message }, 'could not answer in chat'));

/** The conversation and the teammate, or null after explaining what's missing. */
async function identify(s: ChatSource) {
  const thread = await findChatThread(s.app.installation.id, s.thread);
  // Not one of ours: the channel is free to have other conversations in it.
  if (!thread) return null;
  const person = await resolveChatPerson(s.app.installation.id, s.externalUserId, s.fetchPerson);
  if (!person.ok) {
    await tellSafely(
      s,
      `Nothing was sent or changed: ${s.app.plugin.manifest.name} user ${person.name ?? 'you'} isn’t linked to a Comms teammate. ` +
        'An admin can link you in Comms under Settings → Admin → Apps.',
    );
    return null;
  }
  const actor: ActingUser = {
    userId: person.userId,
    via: 'chat',
    tokenId: s.app.installation.id,
    access: s.app.ctx.settings.replyMode === 'draft' ? 'drafts' : 'full',
  };
  return { conversationId: thread.conversationId, actor };
}

export async function handleChatReply(r: ChatReply): Promise<string> {
  const text = r.text.trim();
  if (text.startsWith('//')) return 'aside';
  const who = await identify(r);
  if (!who) return 'ignored';
  const { conversationId } = who;
  const actor: ActingUser = {
    ...who.actor,
    origin: {
      installationId: r.app.installation.id,
      ...r.thread,
      externalId: r.externalMessageId,
    },
  };

  if (r.hasFiles) {
    await tellSafely(
      r,
      text
        ? 'Only your text goes to the customer. Send files from Comms.'
        : 'Files can’t be sent from here. Send them from Comms.',
    );
  }
  if (!text) return 'empty';

  return runAsUser(actor, async () => {
    const note = text.match(/^note:\s*([\s\S]+)$/i)?.[1];
    if (note) {
      const res = await sendMessage({ conversationId, body: note, isPrivateNote: true });
      if (!res.ok) await tellSafely(r, `The note was not saved: ${res.error}`);
      return res.ok ? 'note' : 'refused';
    }
    if (actor.access === 'drafts') return draftReply(r, conversationId, actor.userId, text);
    const res = await sendMessage({ conversationId, body: text });
    if (!res.ok) await tellSafely(r, `Not sent: ${res.error}`);
    return res.ok ? 'sent' : 'refused';
  });
}

/** Save the reply for approval, adding to a draft this person already has rather than over it. */
async function draftReply(r: ChatReply, conversationId: string, userId: string, text: string) {
  const existing = await db.query.drafts.findFirst({
    where: and(eq(drafts.conversationId, conversationId), eq(drafts.userId, userId)),
  });
  if (existing?.isPrivateNote && existing.body.trim()) {
    await tellSafely(
      r,
      'Not saved: you have an unfinished note on this conversation in Comms. Post or clear it first.',
    );
    return 'refused';
  }
  const body = existing?.body.trim() ? `${existing.body.trimEnd()}\n${text}` : text;
  await saveDraft({ conversationId, body });
  const shared = await shareMyDraft(conversationId);
  await tellSafely(
    r,
    shared.ok
      ? 'Saved as a draft. It goes out once someone approves it in Comms.'
      : `The draft was not shared: ${shared.error}`,
  );
  return 'drafted';
}

export async function handleChatAction(a: ChatAction): Promise<string> {
  const who = await identify(a);
  if (!who) return 'ignored';
  const { conversationId: id, actor } = who;
  const res = await runAsUser(actor, () => {
    switch (a.action) {
      case 'assign':
        return updateConversation({ id, assigneeId: actor.userId });
      case 'snooze':
        return updateConversation({
          id,
          status: 'snoozed',
          snoozedUntil: new Date(Date.now() + (a.minutes ?? 60) * 60_000).toISOString(),
        });
      case 'close':
        return updateConversation({ id, status: 'closed', snoozedUntil: null });
      case 'reopen':
        return updateConversation({ id, status: 'open', snoozedUntil: null });
    }
  });
  if (!res.ok) {
    await tellSafely(a, res.error);
    return 'refused';
  }
  // The change itself also triggers this, unless someone had already made it:
  // then the card they pressed was out of date and needs redrawing anyway.
  await enqueueIntegration(
    { type: 'chatRefresh', installationId: a.app.installation.id, conversationId: id },
    CHAT_JOB_OPTS,
  );
  return a.action;
}

/**
 * Run `fn` once per delivery id. Slack and Teams both redeliver when an answer
 * is slow or lost, and a repeated delivery must not text the customer twice.
 */
export async function oncePerDelivery(id: string, fn: () => Promise<string>): Promise<string> {
  const key = `comms:chat:delivery:${id}`;
  if (!(await getRedis().set(key, '1', 'EX', 3600, 'NX'))) return 'duplicate';
  try {
    return await fn();
  } catch (err) {
    // Let the redelivery try again.
    await getRedis()
      .del(key)
      .catch(() => {});
    throw err;
  }
}
