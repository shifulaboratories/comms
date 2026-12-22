import {
  GOHIGHLEVEL_WEBHOOK_KEYS,
  VENDORS,
  type RelayProvider,
  type VendorApp,
} from '@comms/connect';

export interface RelayConfig {
  /** Public https address of this relay, no trailing slash. */
  publicUrl: string;
  /** Vendors with credentials. One without is simply not offered. */
  apps: Partial<Record<RelayProvider, VendorApp>>;
  goHighLevelKeys: string[];
  hubspotChannelId?: string;
  /**
   * Who may register an instance. Empty means anyone; otherwise one of these
   * codes is needed, which keeps a relay private.
   */
  accessCodes: string[];
  /** Read the client address from X-Forwarded-For (only behind a proxy you run). */
  trustProxy: boolean;
}

const list = (v: string | undefined) => (v ?? '').split(/[\s,]+/).filter(Boolean);

export function loadRelayConfig(env: Record<string, string | undefined>): RelayConfig {
  const publicUrl = (env.RELAY_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (!publicUrl) throw new Error('Set RELAY_PUBLIC_URL to the https address of this relay.');
  const u = new URL(publicUrl);
  if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1')
    throw new Error('RELAY_PUBLIC_URL must use https.');

  const app = (prefix: string, provider: RelayProvider): VendorApp | undefined => {
    const d = VENDORS[provider];
    const clientId = env[`${prefix}_CLIENT_ID`]?.trim();
    const clientSecret = env[`${prefix}_CLIENT_SECRET`]?.trim();
    if (!clientId || !clientSecret) return undefined;
    const optional = env[`${prefix}_OPTIONAL_SCOPES`];
    return {
      clientId,
      clientSecret,
      authorizeUrl: env[`${prefix}_AUTHORIZE_URL`]?.trim() || d.authorizeUrl,
      tokenUrl: env[`${prefix}_TOKEN_URL`]?.trim() || d.tokenUrl,
      scopes: list(env[`${prefix}_SCOPES`]).length ? list(env[`${prefix}_SCOPES`]) : d.scopes,
      optionalScopes: optional === undefined ? d.optionalScopes : list(optional),
    };
  };

  const gohighlevel = app('GOHIGHLEVEL', 'gohighlevel');
  const hubspot = app('HUBSPOT', 'hubspot');
  const keys = list(env.GOHIGHLEVEL_WEBHOOK_KEYS);
  return {
    publicUrl,
    apps: { ...(gohighlevel ? { gohighlevel } : {}), ...(hubspot ? { hubspot } : {}) },
    goHighLevelKeys: keys.length ? keys : GOHIGHLEVEL_WEBHOOK_KEYS,
    hubspotChannelId: env.HUBSPOT_CHANNEL_ID?.trim() || undefined,
    accessCodes: list(env.RELAY_ACCESS_CODES),
    trustProxy: env.RELAY_TRUST_PROXY === 'true',
  };
}
