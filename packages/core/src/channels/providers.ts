import type { BridgedNetworkId } from './networks.js';
import { BRIDGED_NETWORK_IDS } from './networks.js';

/**
 * A channel provider is a transport that can carry conversations into an
 * inbox. Each one is optional: an install with only iMessage never loads,
 * polls, or shows anything for the others.
 *
 * To add a provider:
 *   1. Add an entry here (and a value to the `channel_provider` enum).
 *   2. Give the worker a way to receive from it (webhook route or sync loop)
 *      that enqueues `InboundJob`s, and a branch in the outbound processor.
 *   3. Add a connect form under Settings → Inboxes & Channels.
 *
 * `docs/channels.md` walks through the Matrix provider as a worked example.
 */
export interface ChannelProviderInfo {
  id: 'bluebubbles' | 'matrix';
  label: string;
  description: string;
  /** Networks this provider can carry. */
  networks: readonly ('imessage' | BridgedNetworkId)[];
  /** How inbound traffic reaches Comms. */
  inbound: 'webhook' | 'sync';
}

export const CHANNEL_PROVIDERS: readonly ChannelProviderInfo[] = [
  {
    id: 'bluebubbles',
    label: 'iMessage (BlueBubbles)',
    description: 'A Mac signed into iMessage running BlueBubbles.',
    networks: ['imessage'],
    inbound: 'webhook',
  },
  {
    id: 'matrix',
    label: 'Other apps (Beeper bridges)',
    description:
      'WhatsApp, Instagram, Messenger, Signal, Telegram, SMS and more through the open-source mautrix bridges, on Beeper or your own Matrix server.',
    networks: BRIDGED_NETWORK_IDS,
    inbound: 'sync',
  },
];

export function providerInfo(id: string): ChannelProviderInfo | null {
  return CHANNEL_PROVIDERS.find((p) => p.id === id) ?? null;
}
