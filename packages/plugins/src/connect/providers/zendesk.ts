import { ApiError } from '../../builtin/http.js';
import type { Adapter, Api, ExternalMessage, PushInput } from '../types.js';

/**
 * Zendesk messaging, through its Conversations API (Sunshine Conversations).
 *
 * Everyone who texts in becomes a messaging user with one ongoing
 * conversation; agents answer from Agent Workspace as with any other channel.
 */

const text = (v: unknown) => (typeof v === 'string' ? v : '');
/** Marks what we posted, so its own webhook is not mistaken for an agent's reply. */
const OURS = { comms: 'true' };

async function ignoreConflict<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) return null;
    throw err;
  }
}

const userId = (input: PushInput) => `comms-${input.contact.id}`;

async function startConversation(api: Api, input: PushInput): Promise<string> {
  const externalId = userId(input);
  const [givenName, ...rest] = (input.contact.name ?? input.contact.phone ?? '').split(' ');
  await ignoreConflict(
    api.json('/users', {
      method: 'POST',
      body: JSON.stringify({
        externalId,
        profile: {
          givenName: givenName || 'Unknown',
          ...(rest.length ? { surname: rest.join(' ') } : {}),
          ...(input.contact.email ? { email: input.contact.email } : {}),
        },
        ...(input.contact.phone ? { metadata: { phone: input.contact.phone } } : {}),
      }),
    }),
  );
  const { conversation } = await api.json<{ conversation: { id: string } }>('/conversations', {
    method: 'POST',
    body: JSON.stringify({
      type: 'personal',
      participants: [{ userExternalId: externalId, subscribeSDKClient: false }],
    }),
  });
  return conversation.id;
}

async function post(api: Api, thread: string, body: unknown): Promise<string> {
  const res = await api.json<{ messages: { id: string }[] }>(
    `/conversations/${encodeURIComponent(thread)}/messages`,
    { method: 'POST', body: JSON.stringify(body) },
  );
  return res.messages[0]!.id;
}

export const zendesk: Adapter = {
  // Zendesk can't be told about delivery, so only a failure is worth saying out loud.
  reports: ['failed'],

  parse(body, settings) {
    const events = (body as { events?: unknown } | null)?.events;
    if (!Array.isArray(events)) return [];
    const out: ExternalMessage[] = [];
    for (const e of events as Record<string, unknown>[]) {
      if (e?.type !== 'conversation:message') continue;
      const p = (e.payload ?? {}) as Record<string, Record<string, unknown>>;
      const m = p.message;
      const thread = text(p.conversation?.id);
      if (!m || !thread || !text(m.id)) continue;
      const author = m.author as { type?: string } | undefined;
      const source = m.source as { type?: string } | undefined;
      if (author?.type !== 'business') continue;
      if ((m.metadata as Record<string, unknown> | undefined)?.comms) continue;
      // Without this a bot greeting would text every customer who writes in.
      if (source?.type !== 'zd:agentWorkspace' && !settings.sendBotReplies) continue;
      const c = (m.content ?? {}) as Record<string, unknown>;
      const media = text(c.mediaUrl);
      out.push({
        externalId: text(m.id),
        address: null, // only people who already have a thread can be answered
        externalThreadId: thread,
        text: text(c.text),
        attachments: media
          ? [
              {
                url: media,
                fileName: text(c.altText) || undefined,
                mimeType: text(c.mediaType) || undefined,
              },
            ]
          : [],
      });
    }
    return out;
  },

  async push(api, input) {
    const thread = input.thread?.externalThreadId ?? (await startConversation(api, input));
    const author =
      input.direction === 'inbound'
        ? { type: 'user', userExternalId: userId(input) }
        : {
            type: 'business',
            ...(input.authorName ? { displayName: input.authorName } : {}),
          };
    // Upload first: a retry after a failed upload must not post the text twice.
    const contents: Record<string, string>[] = input.text
      ? [{ type: 'text', text: input.text }]
      : [];
    for (const f of input.files) {
      const form = new FormData();
      form.set(
        'source',
        new Blob([(await f.bytes()) as Uint8Array<ArrayBuffer>], { type: f.mimeType }),
        f.fileName,
      );
      const { attachment } = await api.json<{ attachment: { mediaUrl: string } }>(
        '/attachments?access=public',
        { method: 'POST', body: form },
      );
      contents.push({
        type: /^image\//.test(f.mimeType) ? 'image' : 'file',
        mediaUrl: attachment.mediaUrl,
      });
    }
    const ids: string[] = [];
    for (const content of contents)
      ids.push(await post(api, thread, { author, content, metadata: OURS }));
    if (!ids.length) return null;
    return { externalId: ids[0]!, externalContactId: userId(input), externalThreadId: thread };
  },

  async report(api, r) {
    if (r.status !== 'failed' || !r.externalThreadId) return;
    await post(api, r.externalThreadId, {
      author: { type: 'business', displayName: 'Comms' },
      content: { type: 'text', text: `Not delivered: ${r.error ?? 'the text could not be sent.'}` },
      metadata: OURS,
    });
  },
};
