import type { PluginContext } from '@comms/plugin-sdk';

/**
 * Team chat apps mirror conversations into a channel of a chat tool the team
 * already lives in, and carry replies and ticket actions back.
 *
 * Everything that differs between Slack and Teams sits behind this interface;
 * `mirror.ts` (Comms → chat) and the web app's inbound handler (chat → Comms)
 * are shared.
 */
export interface ChatAdapter {
  id: 'slack' | 'teams';
  name: string;
  /** Post the card that opens a thread. */
  postRoot(ctx: PluginContext, card: ConversationCard): Promise<ThreadRef>;
  /** Redraw it after the status or assignee changed. */
  updateRoot(ctx: PluginContext, thread: ThreadRef, card: ConversationCard): Promise<void>;
  postReply(ctx: PluginContext, thread: ThreadRef, reply: ThreadReply): Promise<void>;
  /** Tick a thread reply once it reached the customer. Omitted where bots can't react. */
  markSent?(ctx: PluginContext, thread: ThreadRef, externalMessageId: string): Promise<void>;
}

export interface ThreadRef {
  channelId: string;
  threadId: string;
}

export interface ConversationCard {
  name: string;
  /** "+15551234567 · Support · #1042" */
  detail: string;
  /** The message that opened the thread. */
  opening: string;
  status: string;
  priority: string;
  assignee: string | null;
  /** Null when Comms has no address of its own yet. */
  url: string | null;
}

export interface ThreadReply {
  author: string;
  from: 'customer' | 'team' | 'comms';
  text: string;
}

/** A person as the chat tool describes them. */
export interface ExternalPerson {
  id: string;
  name: string | null;
  /**
   * Only set when the tool vouches for it: a full member of the connected
   * workspace. Guests from another organisation carry whatever email that
   * organisation's admin typed, which must never sign anyone in to Comms.
   */
  email: string | null;
}

export type ChatActionName = 'assign' | 'snooze' | 'close' | 'reopen';

/** Minutes, because the chat tool's clock and time zone aren't Comms'. */
export const SNOOZE_CHOICES = [
  { label: '1 hour', minutes: 60 },
  { label: '4 hours', minutes: 240 },
  { label: '1 day', minutes: 1440 },
  { label: '1 week', minutes: 10080 },
] as const;

/** An error retrying can't fix: a revoked token, a deleted channel. */
export class ChatSetupError extends Error {}

export function statusLine(card: Pick<ConversationCard, 'status' | 'priority' | 'assignee'>) {
  const status = card.status.charAt(0).toUpperCase() + card.status.slice(1);
  return [
    status,
    card.assignee ? `Assigned to ${card.assignee}` : 'Unassigned',
    card.priority === 'high' || card.priority === 'urgent' ? `${card.priority} priority` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
