/** Vendors that sign in through a developer app, which can be your own or a relay's. */
export const RELAY_PROVIDERS = ['gohighlevel', 'hubspot'] as const;
export type RelayProvider = (typeof RELAY_PROVIDERS)[number];

export function isRelayProvider(v: unknown): v is RelayProvider {
  return typeof v === 'string' && (RELAY_PROVIDERS as readonly string[]).includes(v);
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires, from the moment it was issued. */
  expiresIn: number;
  scope?: string;
}

/** What an instance receives, once opened. */
export type RelayEvent = { id: string; at: string } & (
  | {
      type: 'oauth.connected';
      /** From the instance's own oauth/start call; unknown sessions are ignored. */
      sessionId: string;
      provider: RelayProvider;
      accountId: string;
      tokens: TokenSet;
    }
  /** The vendor uninstalled the app, or another Comms connected the same account. */
  | {
      type: 'account.revoked';
      provider: RelayProvider;
      accountId: string;
      reason: 'uninstalled' | 'replaced';
    }
  /** A vendor webhook for one of this instance's accounts. Signature already checked. */
  | { type: 'webhook'; provider: RelayProvider; accountId: string; body: unknown }
  /** A POST to one of this instance's private hook URLs. The instance checks its signature. */
  | { type: 'hook'; hookId: string; headers: Record<string, string>; body: string }
);

export type RelayEventInput = RelayEvent extends infer E
  ? E extends RelayEvent
    ? Omit<E, 'id' | 'at'>
    : never
  : never;

/** An event as it waits at the relay: ciphertext only the instance can open. */
export interface SealedEvent {
  id: string;
  sealed: string;
}

export interface RelayInfo {
  instanceId: string;
  providers: {
    id: RelayProvider;
    /** HubSpot: the shared app's custom channel, when the operator registered one. */
    channelId?: string;
  }[];
}

/** Undelivered events are dropped after this long: a day-old text should not go out late. */
export const EVENT_TTL_MS = 24 * 60 * 60 * 1000;
