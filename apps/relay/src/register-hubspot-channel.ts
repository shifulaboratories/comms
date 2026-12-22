/**
 * Registers "Comms" as a HubSpot custom channel for the relay's app. Run once
 * by whoever operates the relay, then set the printed id as HUBSPOT_CHANNEL_ID.
 *
 *   RELAY_PUBLIC_URL=… HUBSPOT_APP_ID=… HUBSPOT_DEVELOPER_API_KEY=… \
 *     pnpm --filter @comms/relay register-hubspot-channel
 */
async function main() {
  const base = process.env.RELAY_PUBLIC_URL?.replace(/\/+$/, '');
  const appId = process.env.HUBSPOT_APP_ID;
  const key = process.env.HUBSPOT_DEVELOPER_API_KEY;
  if (!base || !appId || !key)
    throw new Error('Set RELAY_PUBLIC_URL, HUBSPOT_APP_ID and HUBSPOT_DEVELOPER_API_KEY.');
  const url = new URL('https://api.hubapi.com/conversations/custom-channels/2026-09');
  url.searchParams.set('hapikey', key);
  url.searchParams.set('appId', appId);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: process.env.HUBSPOT_CHANNEL_NAME ?? 'iMessage (Comms)',
      channelDescription: 'Text customers over iMessage through your own Comms.',
      webhookUrl: `${base}/webhooks/hubspot`,
      channelAccountConnectionRedirectUrl: `${base}/channel/hubspot`,
      capabilities: {
        deliveryIdentifierTypes: ['HS_PHONE_NUMBER', 'HS_EMAIL_ADDRESS'],
        richText: [],
        allowInlineImages: false,
        allowOutgoingMessages: true,
        outgoingAttachmentTypes: ['FILE'],
        allowedFileAttachmentMimeTypes: ['image/*', 'video/*', 'audio/*', 'application/pdf'],
        maxFileAttachmentCount: 5,
        maxFileAttachmentSizeBytes: 25_000_000,
        maxTotalFileAttachmentSizeBytes: 50_000_000,
        threadingModel: 'INTEGRATION_THREAD_ID',
      },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HubSpot answered ${res.status}: ${text.slice(0, 500)}`);
  console.log(text);
  console.log('Set HUBSPOT_CHANNEL_ID to the "id" above and restart the relay.');
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
