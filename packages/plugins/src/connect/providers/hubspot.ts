import type { Adapter, Api, ExternalMessage, PushInput } from '../types.js';

/**
 * HubSpot Custom Channel: Comms as a channel in HubSpot's own inbox.
 *
 * Contact sync and the sidebar stay with the HubSpot app; this only carries
 * messages. Our conversation id doubles as HubSpot's "integration thread id".
 */

export const CHANNELS = '/conversations/custom-channels/2026-09';

type Identifier = { type?: string; value?: string };

const text = (v: unknown) => (typeof v === 'string' ? v : '');

export function deliveryIdentifier(address: string) {
  return {
    type: address.includes('@')
      ? 'HS_EMAIL_ADDRESS'
      : /^\+\d+$/.test(address)
        ? 'HS_PHONE_NUMBER'
        : 'CHANNEL_SPECIFIC_OPAQUE_ID',
    value: address,
  };
}

async function upload(api: Api, input: PushInput) {
  const attachments: unknown[] = [];
  for (const f of input.files) {
    const form = new FormData();
    form.set(
      'file',
      new Blob([(await f.bytes()) as Uint8Array<ArrayBuffer>], { type: f.mimeType }),
      f.fileName,
    );
    form.set('fileName', `${input.messageId}-${f.fileName}`);
    form.set('folderPath', '/comms');
    form.set('options', JSON.stringify({ access: 'PRIVATE' }));
    const { id } = await api.json<{ id: string }>('/files/v3/files', {
      method: 'POST',
      body: form,
    });
    attachments.push({
      type: 'FILE',
      fileId: id,
      fileUsageType: /^image\//.test(f.mimeType)
        ? 'IMAGE'
        : /^audio\//.test(f.mimeType)
          ? 'AUDIO'
          : 'OTHER',
    });
  }
  return attachments;
}

export const hubspot: Adapter = {
  reports: ['sent', 'read', 'failed'],

  parse(body, settings) {
    const b = body as Record<string, unknown> | null;
    const m = b?.message as Record<string, unknown> | undefined;
    if (b?.type !== 'OUTGOING_CHANNEL_MESSAGE_CREATED' || !m || !text(m.id)) return [];
    // One portal can hold channels of several Comms installs; only ours is ours.
    if (!settings.channelAccountId || String(m.channelAccountId) !== settings.channelAccountId)
      return [];
    const thread = Array.isArray(b.channelIntegrationThreadIds)
      ? b.channelIntegrationThreadIds[0]
      : null;
    const recipients = (Array.isArray(m.recipients) ? m.recipients : []) as Record<
      string,
      unknown
    >[];
    const to = recipients
      // HubSpot's own reference spells this both ways.
      .map((r) => (r.deliveryIdentifier ?? r.deliverIdentifier) as Identifier | undefined)
      .find((d) => d?.value);
    const files = (Array.isArray(m.attachments) ? m.attachments : []) as Record<string, unknown>[];
    const out: ExternalMessage = {
      externalId: text(m.id),
      address: to?.type === 'CHANNEL_SPECIFIC_OPAQUE_ID' ? null : (to?.value ?? null),
      conversationId: text(thread) || null,
      text: text(m.text),
      attachments: files
        .filter((f) => f.type === 'FILE' && (f.fileId || f.url))
        .map((f) => ({
          url: text(f.url) || `file:${String(f.fileId)}`,
          fileName: text(f.name) || undefined,
        })),
    };
    return [out];
  },

  async resolveAttachments(api, m) {
    return Promise.all(
      m.attachments.map(async (a) => {
        if (!a.url.startsWith('file:')) return a;
        const f = await api.json<{ url: string; name?: string; extension?: string }>(
          `/files/v3/files/${encodeURIComponent(a.url.slice(5))}/signed-url`,
        );
        const name = f.name && f.extension ? `${f.name}.${f.extension}` : f.name;
        return { url: f.url, fileName: a.fileName ?? name };
      }),
    );
  },

  async push(api, input) {
    const { channelAccountId, channelAddress } = api.settings;
    const address = input.contact.phone ?? input.contact.email;
    if (!channelAccountId || !address) return null;
    const them = {
      deliveryIdentifier: deliveryIdentifier(address),
      ...(input.contact.name ? { name: input.contact.name } : {}),
    };
    const us = { deliveryIdentifier: deliveryIdentifier(channelAddress ?? 'comms') };
    const incoming = input.direction === 'inbound';
    const attachments = await upload(api, input);
    const res = await api.json<{ id: string; conversationsThreadId?: string }>(
      `${CHANNELS}/${channelId(api)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({
          text: input.text,
          channelAccountId,
          integrationThreadId: input.conversationId,
          integrationIdempotencyId: input.messageId,
          messageDirection: incoming ? 'INCOMING' : 'OUTGOING',
          senders: [incoming ? them : us],
          recipients: [incoming ? us : them],
          timestamp: input.at.toISOString(),
          ...(attachments.length ? { attachments } : {}),
        }),
      },
    );
    return { externalId: res.id, externalThreadId: res.conversationsThreadId ?? null };
  },

  async report(api, r) {
    await api.json(
      `${CHANNELS}/${channelId(api)}/messages/${encodeURIComponent(r.externalId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          statusType: r.status.toUpperCase(),
          ...(r.status === 'failed' ? { errorMessage: r.error ?? 'Not delivered.' } : {}),
        }),
      },
    );
  },
};

function channelId(api: Api): string {
  const id = api.settings.channelId;
  if (!id) throw new Error('Set up the HubSpot channel first.');
  return id;
}
