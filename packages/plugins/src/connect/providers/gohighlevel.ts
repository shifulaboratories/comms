import type { Adapter, Api, ExternalMessage, PushInput } from '../types.js';
import { ApiError } from '../../builtin/http.js';

/**
 * GoHighLevel: Comms as a sub-account's SMS provider.
 *
 * Whatever a person, workflow or campaign sends as SMS there is posted to us;
 * texts coming in are written into the contact's conversation, along with what
 * the team replies from Comms.
 */

const MAX_FILE = 5 * 1024 * 1024;
const MAX_FILES = 5;

const text = (v: unknown) => (typeof v === 'string' ? v : '');

async function findContact(api: Api, input: PushInput): Promise<string | null> {
  const { phone, email } = input.contact;
  const q = new URLSearchParams({ locationId: api.connection.externalAccountId });
  if (phone) q.set('number', phone);
  else if (email) q.set('email', email);
  else return null;
  const found = await api.json<{ contact?: { id?: string } | null }>(
    `/contacts/search/duplicate?${q}`,
  );
  if (found.contact?.id) return found.contact.id;
  if (api.settings.createContacts === false) return null;
  const made = await api.json<{ contact: { id: string } }>('/contacts/upsert', {
    method: 'POST',
    body: JSON.stringify({
      locationId: api.connection.externalAccountId,
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
      ...(input.contact.name ? { name: input.contact.name } : {}),
      source: 'Comms',
    }),
  });
  return made.contact.id;
}

async function upload(api: Api, contactId: string, input: PushInput) {
  const urls: string[] = [];
  const skipped: string[] = [];
  for (const f of input.files) {
    const bytes =
      urls.length < MAX_FILES && (f.size ?? 0) <= MAX_FILE ? await f.bytes() : new Uint8Array();
    if (!bytes.byteLength || bytes.byteLength > MAX_FILE) {
      skipped.push(`[${f.fileName} is in Comms]`);
      continue;
    }
    const form = new FormData();
    form.set('contactId', contactId);
    form.set('locationId', api.connection.externalAccountId);
    form.set(
      'fileAttachment',
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: f.mimeType }),
      f.fileName,
    );
    const res = await api.json<{ uploadedFiles?: Record<string, string> }>(
      '/conversations/messages/upload',
      { method: 'POST', body: form },
    );
    urls.push(...Object.values(res.uploadedFiles ?? {}));
  }
  return { urls, skipped };
}

export const gohighlevel: Adapter = {
  // "sent" has no equivalent: a message there is pending until it is delivered.
  reports: ['delivered', 'read', 'failed'],

  parse(body) {
    const b = body as Record<string, unknown> | null;
    // Other channels (Email, calls) can reach the same URL; only texts are ours.
    if (!b || b.type !== 'SMS' || !text(b.messageId)) return [];
    const m: ExternalMessage = {
      externalId: text(b.messageId),
      address: text(b.phone) || null,
      externalContactId: text(b.contactId) || null,
      text: text(b.message),
      attachments: (Array.isArray(b.attachments) ? b.attachments : [])
        .filter((u): u is string => typeof u === 'string')
        .map((url) => ({ url })),
    };
    return [m];
  },

  async push(api, input) {
    const send = async (contactId: string) => {
      const { urls, skipped } = await upload(api, contactId, input);
      return api.json<{ messageId: string; conversationId?: string }>(
        '/conversations/messages/inbound',
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'SMS',
            contactId,
            message: [input.text, ...skipped].filter(Boolean).join('\n'),
            ...(urls.length ? { attachments: urls } : {}),
            // Left out, GoHighLevel files it as outbound.
            direction: input.direction,
            date: input.at.toISOString(),
          }),
        },
      );
    };
    const known = input.thread?.externalContactId;
    let contactId = known ?? (await findContact(api, input));
    if (!contactId) return null;
    let res;
    try {
      res = await send(contactId);
    } catch (err) {
      // The contact was deleted or merged since we linked it: look again, once.
      if (!known || !(err instanceof ApiError) || ![400, 404, 422].includes(err.status)) throw err;
      contactId = await findContact(api, input);
      if (!contactId) return null;
      if (contactId === known) throw err;
      res = await send(contactId);
    }
    return {
      externalId: res.messageId,
      externalContactId: contactId,
      externalThreadId: res.conversationId,
    };
  },

  async report(api, r) {
    await api.json(`/conversations/messages/${encodeURIComponent(r.externalId)}/status`, {
      method: 'PUT',
      body: JSON.stringify({
        status: r.status,
        ...(r.status === 'failed'
          ? {
              error: {
                code: 'comms_not_sent',
                type: 'provider',
                message: r.error ?? 'Not delivered.',
              },
            }
          : {}),
      }),
    });
  },
};
