import 'server-only';
import {
  parseTeamsThread,
  rememberServiceUrl,
  teamsAdapter,
  teamsPerson,
  teamsToPlain,
  type ChatActionName,
  type LoadedPlugin,
} from '@comms/plugins';
import { handleChatAction, handleChatReply, oncePerDelivery, type ChatSource } from './handle';

export interface TeamsActivity {
  type?: string;
  id?: string;
  channelId?: string;
  serviceUrl?: string;
  text?: string;
  value?: { comms?: string; minutes?: number };
  from?: { id?: string; role?: string };
  recipient?: { id?: string };
  conversation?: { id?: string };
  channelData?: { tenant?: { id?: string }; team?: { id?: string } };
  entities?: { type?: string; text?: string; mentioned?: { id?: string } }[];
  attachments?: { contentType?: string }[];
}

const ACTIONS: readonly string[] = [
  'assign',
  'snooze',
  'close',
  'reopen',
] satisfies ChatActionName[];

/** One verified activity from Teams. */
export async function handleTeamsActivity(app: LoadedPlugin, a: TeamsActivity): Promise<string> {
  const tenant = String(app.ctx.settings.tenantId ?? '').trim();
  if (a.channelData?.tenant?.id?.toLowerCase() !== tenant.toLowerCase()) return 'other tenant';
  if (a.serviceUrl) await rememberServiceUrl(app.ctx, a.serviceUrl);
  if (a.type !== 'message' || !a.id || !a.from?.id || a.from.role === 'bot') return 'ignored';
  const thread = parseTeamsThread(a.conversation?.id ?? '');
  if (!thread) return 'ignored';

  const userId = a.from.id;
  const source: ChatSource = {
    app,
    thread,
    externalUserId: userId,
    fetchPerson: () => teamsPerson(app.ctx, a.channelData?.team?.id ?? thread.channelId, userId),
    // Teams has no "only you can see this" for a plain reply.
    tell: (text) =>
      teamsAdapter.postReply(app.ctx, thread, { author: 'Comms', from: 'comms', text }),
  };
  return oncePerDelivery(`teams:${app.installation.id}:${a.id}`, () => {
    const action = a.value?.comms;
    if (action) {
      if (!ACTIONS.includes(action)) return Promise.resolve('ignored');
      const minutes = Number(a.value?.minutes);
      return handleChatAction({
        ...source,
        action: action as ChatActionName,
        minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : undefined,
      });
    }
    // The new post itself, not a reply to it.
    if (a.id === thread.threadId) return Promise.resolve('ignored');
    return handleChatReply({
      ...source,
      externalMessageId: a.id!,
      text: teamsToPlain(a),
      // Teams attaches an HTML copy of every formatted message; that's no file.
      hasFiles: Boolean(a.attachments?.some((f) => f.contentType !== 'text/html')),
    });
  });
}
