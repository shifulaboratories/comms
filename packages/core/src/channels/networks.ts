/**
 * The messaging networks Comms can show in an inbox, and how to recognise
 * each one when it arrives through a bridge.
 *
 * iMessage arrives natively through BlueBubbles. Everything else arrives
 * through a Matrix bridge (Beeper's open-source mautrix bridges, or any bridge
 * that follows the `m.bridge` state convention). Every bridged network is OFF
 * until an admin turns it on for a connection — see {@link ChannelSettings}.
 *
 * The `id` doubles as the `channel_type` enum value stored on conversations,
 * so adding a network here also needs a migration that extends that enum.
 */
export const NETWORKS = [
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    short: 'WA',
    color: '#25D366',
    bridge: 'mautrix-whatsapp',
    protocols: ['whatsapp'],
  },
  {
    id: 'instagram',
    label: 'Instagram',
    short: 'IG',
    color: '#E1306C',
    bridge: 'mautrix-meta (Instagram mode)',
    protocols: ['instagram', 'instagramgo'],
  },
  {
    id: 'messenger',
    label: 'Messenger',
    short: 'FB',
    color: '#0084FF',
    bridge: 'mautrix-meta (Messenger mode)',
    protocols: ['facebook', 'facebookgo', 'messenger', 'facebook-e2ee'],
  },
  {
    id: 'signal',
    label: 'Signal',
    short: 'SG',
    color: '#3A76F0',
    bridge: 'mautrix-signal',
    protocols: ['signal', 'signalgo'],
  },
  {
    id: 'telegram',
    label: 'Telegram',
    short: 'TG',
    color: '#229ED9',
    bridge: 'mautrix-telegram',
    protocols: ['telegram', 'telegramgo'],
  },
  {
    id: 'sms',
    label: 'SMS / RCS',
    short: 'SMS',
    color: '#4B5563',
    bridge: 'mautrix-gmessages (Google Messages)',
    protocols: ['gmessages', 'googlemessages', 'sms', 'gvoice', 'googlevoice'],
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    short: 'IN',
    color: '#0A66C2',
    bridge: 'mautrix-linkedin',
    protocols: ['linkedin'],
  },
  {
    id: 'discord',
    label: 'Discord',
    short: 'DC',
    color: '#5865F2',
    bridge: 'mautrix-discord',
    protocols: ['discord', 'discordgo'],
  },
  {
    id: 'slack',
    label: 'Slack',
    short: 'SL',
    color: '#4A154B',
    bridge: 'mautrix-slack',
    protocols: ['slack', 'slackgo'],
  },
  {
    id: 'x',
    label: 'X (Twitter)',
    short: 'X',
    color: '#000000',
    bridge: 'mautrix-twitter',
    protocols: ['twitter', 'x'],
  },
] as const;

export type BridgedNetworkId = (typeof NETWORKS)[number]['id'];

/** Every value of the `channel_type` enum: iMessage, the bridged networks, and a catch-all. */
export type ChannelTypeId = 'imessage' | BridgedNetworkId | 'other' | 'multi';

export const BRIDGED_NETWORK_IDS: readonly BridgedNetworkId[] = NETWORKS.map((n) => n.id);

export function isBridgedNetwork(value: unknown): value is BridgedNetworkId {
  return typeof value === 'string' && (BRIDGED_NETWORK_IDS as readonly string[]).includes(value);
}

export function networkInfo(id: string | null | undefined) {
  return NETWORKS.find((n) => n.id === id) ?? null;
}

/** Human label for any channel type, including iMessage. */
export function channelLabel(id: string | null | undefined): string {
  if (!id || id === 'imessage') return 'iMessage';
  if (id === 'multi') return 'Other apps';
  return networkInfo(id)?.label ?? 'Other';
}

/**
 * Map a bridge's `protocol.id` (from its `m.bridge` state event) to a network.
 *
 * Bridges are not consistent about these ids — the Go rewrites of several
 * mautrix bridges append `go`, Beeper's builds sometimes differ again — so an
 * exact match is tried first and a substring match second. An unknown bridge
 * still works; it just shows up as "Other".
 */
export function networkFromProtocol(
  protocolId: string | null | undefined,
): BridgedNetworkId | null {
  const raw = (protocolId ?? '').trim().toLowerCase();
  if (!raw) return null;
  for (const n of NETWORKS) {
    if ((n.protocols as readonly string[]).includes(raw)) return n.id;
  }
  for (const n of NETWORKS) {
    if ((n.protocols as readonly string[]).some((p) => raw.includes(p))) return n.id;
  }
  return null;
}

/**
 * Settings stored on a bridged channel connection. `enabledNetworks` starts
 * EMPTY: connecting an account ingests nothing until the admin explicitly
 * switches a network on, so no platform is ever on by default.
 */
export interface ChannelSettings {
  enabledNetworks?: string[];
  /** Join rooms the bridge invites us to (new chats). On unless turned off. */
  autoJoinInvites?: boolean;
}

export function enabledNetworksOf(
  settings: ChannelSettings | null | undefined,
): BridgedNetworkId[] {
  return (settings?.enabledNetworks ?? []).filter(isBridgedNetwork);
}
