import 'server-only';
import { logger } from '@comms/core';
import {
  slackCall,
  slackPerson,
  slackToPlain,
  type ChatActionName,
  type LoadedPlugin,
} from '@comms/plugins';
import { handleChatAction, handleChatReply, oncePerDelivery, type ChatSource } from './handle';

const log = logger.child({ module: 'chat.slack' });

interface SlackMessageEvent {
  type?: string;
  subtype?: string;
  channel?: string;
  user?: string;
  bot_id?: string;
  text?: string;
  blocks?: unknown[];
  files?: unknown[];
  ts?: string;
  thread_ts?: string;
}

interface SlackInteraction {
  type?: string;
  trigger_id?: string;
  user?: { id?: string };
  channel?: { id?: string };
  message?: { ts?: string };
  container?: { message_ts?: string; channel_id?: string };
  actions?: { action_id?: string; action_ts?: string; selected_option?: { value?: string } }[];
}

function source(app: LoadedPlugin, channelId: string, threadId: string, user: string): ChatSource {
  return {
    app,
    thread: { channelId, threadId },
    externalUserId: user,
    fetchPerson: () => slackPerson(app.ctx, user),
    tell: async (text) => {
      await slackCall(app.ctx, 'chat.postEphemeral', {
        channel: channelId,
        thread_ts: threadId,
        user,
        text,
      });
    },
  };
}

/** The Events API envelope, from HTTP or Socket Mode. */
export async function handleSlackEvent(
  app: LoadedPlugin,
  body: { event_id?: string; event?: SlackMessageEvent },
): Promise<string> {
  const e = body.event;
  if (e?.type !== 'message' || !e.channel || !e.user || !e.ts) return 'ignored';
  // Only new messages by people: no edits, joins or bots (including ourselves).
  if (e.bot_id || (e.subtype && !['file_share', 'thread_broadcast'].includes(e.subtype))) {
    return 'ignored';
  }
  if (!e.thread_ts || e.thread_ts === e.ts) return 'ignored';

  const names = new Map<string, string>();
  slackToPlain(e, (id) => {
    names.set(id, '');
    return '';
  });
  await Promise.all(
    [...names.keys()].map((id) =>
      slackPerson(app.ctx, id).then(
        (p) => names.set(id, p.name ?? ''),
        () => undefined,
      ),
    ),
  );
  const { channel, ts, thread_ts, user } = e;
  return oncePerDelivery(`slack:${app.installation.id}:${channel}:${ts}`, () =>
    handleChatReply({
      ...source(app, channel, thread_ts, user),
      externalMessageId: ts,
      text: slackToPlain(e, (id) => names.get(id) ?? ''),
      hasFiles: Boolean(e.files?.length),
    }),
  );
}

const ACTIONS: Record<string, ChatActionName> = {
  comms_assign: 'assign',
  comms_snooze: 'snooze',
  comms_close: 'close',
  comms_reopen: 'reopen',
};

/** A button or menu on a card. */
export async function handleSlackInteraction(
  app: LoadedPlugin,
  p: SlackInteraction,
): Promise<string> {
  const pressed = p.actions?.[0];
  const action = ACTIONS[pressed?.action_id ?? ''];
  const channel = p.container?.channel_id ?? p.channel?.id;
  const ts = p.container?.message_ts ?? p.message?.ts;
  if (p.type !== 'block_actions' || !action || !channel || !ts || !p.user?.id) return 'ignored';
  const minutes = Number(pressed?.selected_option?.value);
  return oncePerDelivery(
    `slack:${app.installation.id}:${p.user.id}:${pressed?.action_ts ?? p.trigger_id}`,
    () =>
      handleChatAction({
        ...source(app, channel, ts, p.user!.id!),
        action,
        minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : undefined,
      }),
  ).then((result) => {
    log.debug({ action, result }, 'slack action');
    return result;
  });
}
