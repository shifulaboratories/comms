import { putHubSpotChannel } from '@comms/connect';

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
  const developerKey = process.env.HUBSPOT_DEVELOPER_API_KEY;
  if (!base || !appId || !developerKey)
    throw new Error('Set RELAY_PUBLIC_URL, HUBSPOT_APP_ID and HUBSPOT_DEVELOPER_API_KEY.');
  const id = await putHubSpotChannel({
    appId,
    developerKey,
    webhookUrl: `${base}/webhooks/hubspot`,
    connectUrl: `${base}/channel/hubspot`,
    name: process.env.HUBSPOT_CHANNEL_NAME,
  });
  console.log(`Set HUBSPOT_CHANNEL_ID=${id} and restart the relay.`);
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
