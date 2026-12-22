import type { RelayProvider, TokenSet } from './protocol.js';

/** A developer app at a vendor: the one a self-hoster made, or the one a relay shares. */
export interface VendorApp {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  /** Asked for, but an account that can't grant them may still sign in. */
  optionalScopes: string[];
}

export const VENDOR_NAME: Record<RelayProvider, string> = {
  gohighlevel: 'GoHighLevel',
  hubspot: 'HubSpot',
};

export const VENDORS: Record<RelayProvider, Omit<VendorApp, 'clientId' | 'clientSecret'>> = {
  gohighlevel: {
    authorizeUrl: 'https://marketplace.gohighlevel.com/oauth/chooselocation',
    tokenUrl: 'https://services.leadconnectorhq.com/oauth/token',
    scopes: [
      'contacts.readonly',
      'contacts.write',
      'conversations.readonly',
      'conversations.write',
      'conversations/message.readonly',
      'conversations/message.write',
      'locations.readonly',
    ],
    optionalScopes: [],
  },
  hubspot: {
    authorizeUrl: 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: 'https://api.hubspot.com/oauth/2026-09/token',
    scopes: [
      'oauth',
      'crm.objects.contacts.read',
      'crm.objects.contacts.write',
      'crm.objects.deals.read',
    ],
    optionalScopes: [
      'conversations.read',
      'conversations.custom_channels.read',
      'conversations.custom_channels.write',
      'files',
      'crm.schemas.contacts.write',
    ],
  },
};

export class VendorError extends Error {
  constructor(
    message: string,
    /** `invalid_grant`: this sign-in is dead. `vendor_unreachable`: try again later. */
    readonly code: 'invalid_grant' | 'vendor_unreachable',
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

/** Where to send a browser to approve the app. */
export function authorizeUrl(app: VendorApp, redirectUri: string, state: string): string {
  const to = new URL(app.authorizeUrl);
  to.searchParams.set('response_type', 'code');
  to.searchParams.set('client_id', app.clientId);
  to.searchParams.set('redirect_uri', redirectUri);
  to.searchParams.set('scope', app.scopes.join(' '));
  if (app.optionalScopes.length)
    to.searchParams.set('optional_scope', app.optionalScopes.join(' '));
  to.searchParams.set('state', state);
  return to.href;
}

/** Trade a code or a refresh token for tokens. `accountId` is null for an agency-wide GoHighLevel install. */
export async function requestTokens(
  provider: RelayProvider,
  app: VendorApp,
  grant: Record<string, string>,
  f: typeof fetch = fetch,
): Promise<{ tokens: TokenSet; accountId: string | null }> {
  const name = VENDOR_NAME[provider];
  let res: Response;
  try {
    res = await f(app.tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        ...(provider === 'gohighlevel' ? { version: 'v3' } : {}),
      },
      body: new URLSearchParams({
        client_id: app.clientId,
        client_secret: app.clientSecret,
        ...(provider === 'gohighlevel' ? { user_type: 'Location' } : {}),
        ...grant,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new VendorError(`${name} did not answer.`, 'vendor_unreachable');
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    // 4xx is about this grant and won't get better; 429 and 5xx might.
    // Nor is a wrong app secret the account's fault: nobody should be disconnected for it.
    const final =
      res.status >= 400 &&
      res.status < 500 &&
      res.status !== 429 &&
      body?.error !== 'invalid_client';
    throw final
      ? new VendorError(`${name} refused the sign-in.`, 'invalid_grant', res.status)
      : new VendorError(`${name} had a problem.`, 'vendor_unreachable', res.status);
  }
  const accessToken = body?.access_token;
  const refreshToken = body?.refresh_token ?? grant.refresh_token;
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string')
    throw new VendorError(`${name} sent no token.`, 'vendor_unreachable', res.status);
  const account = provider === 'gohighlevel' ? body?.locationId : body?.hub_id;
  return {
    tokens: {
      accessToken,
      refreshToken,
      expiresIn: Number(body?.expires_in) || 1800,
      scope: typeof body?.scope === 'string' ? body.scope : undefined,
    },
    accountId: account ? String(account) : null,
  };
}

/**
 * Register Comms as a channel of a HubSpot app, or point an existing one at a
 * new address. HubSpot only takes the developer API key here, which can manage
 * every app in the account, so callers use it once and never keep it.
 */
export async function putHubSpotChannel(
  input: {
    appId: string;
    developerKey: string;
    webhookUrl: string;
    /** Set to update that channel instead of making one. */
    channelId?: string;
    /** Where HubSpot's own "connect a channel" screen sends people. */
    connectUrl: string;
    name?: string;
  },
  f: typeof fetch = fetch,
): Promise<string> {
  const url = new URL(
    `https://api.hubapi.com/conversations/custom-channels/2026-09${input.channelId ? `/${encodeURIComponent(input.channelId)}` : ''}`,
  );
  url.searchParams.set('hapikey', input.developerKey);
  url.searchParams.set('appId', input.appId);
  const addresses = {
    webhookUrl: input.webhookUrl,
    channelAccountConnectionRedirectUrl: input.connectUrl,
  };
  let res: Response;
  try {
    res = await f(url, {
      method: input.channelId ? 'PATCH' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        input.channelId
          ? addresses
          : {
              ...addresses,
              name: input.name ?? 'iMessage (Comms)',
              channelDescription: 'Text customers over iMessage through your own Comms.',
              capabilities: {
                deliveryIdentifierTypes: ['HS_PHONE_NUMBER', 'HS_EMAIL_ADDRESS'],
                richText: [],
                allowInlineImages: false,
                allowOutgoingMessages: true,
                outgoingAttachmentTypes: ['FILE'],
                allowedFileAttachmentMimeTypes: [
                  'image/*',
                  'video/*',
                  'audio/*',
                  'application/pdf',
                ],
                maxFileAttachmentCount: 5,
                maxFileAttachmentSizeBytes: 25_000_000,
                maxTotalFileAttachmentSizeBytes: 50_000_000,
                threadingModel: 'INTEGRATION_THREAD_ID',
              },
            },
      ),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    // Not the original error: it can quote the address, and the key is in it.
    throw new VendorError('HubSpot did not answer.', 'vendor_unreachable');
  }
  const body = (await res.json().catch(() => null)) as {
    id?: string | number;
    message?: string;
  } | null;
  const id = body?.id ?? input.channelId;
  if (!res.ok || !id)
    throw new VendorError(
      `HubSpot answered ${res.status}${body?.message ? `: ${body.message.replaceAll(input.developerKey, '…').slice(0, 300)}` : '.'}`,
      'vendor_unreachable',
      res.status,
    );
  return String(id);
}
