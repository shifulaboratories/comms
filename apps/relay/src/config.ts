import { GOHIGHLEVEL_WEBHOOK_KEYS, type RelayProvider } from '@comms/connect';

export interface VendorApp {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  optionalScopes: string[];
}

export interface RelayConfig {
  /** Public https address of this relay, no trailing slash. */
  publicUrl: string;
  /** Vendors with credentials. One without is simply not offered. */
  apps: Partial<Record<RelayProvider, VendorApp>>;
  goHighLevelKeys: string[];
  hubspotChannelId?: string;
  /**
   * Who may register an instance. Empty means anyone; otherwise one of these
   * codes is needed. This is the switch for a private or paid relay.
   */
  accessCodes: string[];
  /** Read the client address from X-Forwarded-For (only behind a proxy you run). */
  trustProxy: boolean;
}

const list = (v: string | undefined) => (v ?? '').split(/[\s,]+/).filter(Boolean);

const GHL_SCOPES = [
  'contacts.readonly',
  'contacts.write',
  'conversations.readonly',
  'conversations.write',
  'conversations/message.readonly',
  'conversations/message.write',
  'locations.readonly',
];
const HUBSPOT_SCOPES = [
  'oauth',
  'crm.objects.contacts.read',
  'crm.objects.contacts.write',
  'crm.objects.deals.read',
];
const HUBSPOT_OPTIONAL_SCOPES = [
  'conversations.read',
  'conversations.custom_channels.read',
  'conversations.custom_channels.write',
  'files',
  'crm.schemas.contacts.write',
];

export function loadRelayConfig(env: Record<string, string | undefined>): RelayConfig {
  const publicUrl = (env.RELAY_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (!publicUrl) throw new Error('Set RELAY_PUBLIC_URL to the https address of this relay.');
  const u = new URL(publicUrl);
  if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1')
    throw new Error('RELAY_PUBLIC_URL must use https.');

  const app = (
    prefix: string,
    d: { authorizeUrl: string; tokenUrl: string; scopes: string[]; optionalScopes: string[] },
  ): VendorApp | undefined => {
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

  const gohighlevel = app('GOHIGHLEVEL', {
    authorizeUrl: 'https://marketplace.gohighlevel.com/oauth/chooselocation',
    tokenUrl: 'https://services.leadconnectorhq.com/oauth/token',
    scopes: GHL_SCOPES,
    optionalScopes: [],
  });
  const hubspot = app('HUBSPOT', {
    authorizeUrl: 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: 'https://api.hubspot.com/oauth/2026-09/token',
    scopes: HUBSPOT_SCOPES,
    optionalScopes: HUBSPOT_OPTIONAL_SCOPES,
  });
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
