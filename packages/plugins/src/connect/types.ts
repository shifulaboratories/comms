import type { ConnectConnection, ConnectThread } from '@comms/db';

export type ConnectProvider = ConnectConnection['provider'];

export const PROVIDER_NAME: Record<ConnectProvider, string> = {
  gohighlevel: 'GoHighLevel',
  hubspot: 'HubSpot',
  zendesk: 'Zendesk',
};

/** What `credentialsEncrypted` holds. */
export type Credentials =
  | { accessToken: string; refreshToken: string }
  | { keyId: string; keySecret: string; webhookSecret: string };

export interface ConnectSettings {
  /** Signed in through this Comms's own developer app. Missing: through a relay's. */
  via?: 'app';
  /** People who never texted us: how many may be messaged for the first time per 24 h. */
  newContactsPerDay?: number;
  /** Pause first messages while fewer than this % of recent ones got an answer. 0 = off. */
  minReplyRate?: number;
  /** How many messages in a row someone who never answered may get. */
  maxUnanswered?: number;
  /** GoHighLevel: add people who text in as contacts there. */
  createContacts?: boolean;
  /** HubSpot: the developer app's custom channel, and this portal's account on it. */
  channelId?: string;
  channelAccountId?: string;
  /** HubSpot: our end of the channel, as HubSpot addresses it. */
  channelAddress?: string;
  /** Zendesk: where its API is. */
  subdomain?: string;
  /** Zendesk: also send what bots write, not only agents. */
  sendBotReplies?: boolean;
  /** The relay URL that forwards this connection's webhooks, when it needs one. */
  hookId?: string;
  hookUrl?: string;
}

/** Defaults an admin can change per connection. Low on purpose: Apple bans numbers for this. */
export const DEFAULT_LIMITS = { newContactsPerDay: 20, minReplyRate: 15, maxUnanswered: 2 };

/** A message someone wrote on the other side, to be sent by Comms. */
export interface ExternalMessage {
  externalId: string;
  /** Phone or email; may be missing when the thread is already linked. */
  address: string | null;
  externalContactId?: string | null;
  externalThreadId?: string | null;
  /** The Comms conversation, when the other side echoes our own id back. */
  conversationId?: string | null;
  text: string;
  attachments: { url: string; fileName?: string; mimeType?: string }[];
}

export interface PushFile {
  fileName: string;
  mimeType: string;
  size: number | null;
  bytes(): Promise<Uint8Array>;
}

/** A Comms message to be copied to the other side. */
export interface PushInput {
  direction: 'inbound' | 'outbound';
  messageId: string;
  conversationId: string;
  text: string;
  at: Date;
  files: PushFile[];
  contact: { id: string; name: string | null; phone: string | null; email: string | null };
  authorName: string | null;
  thread: Pick<ConnectThread, 'externalContactId' | 'externalThreadId'> | null;
}

export interface PushResult {
  externalId: string;
  externalContactId?: string | null;
  externalThreadId?: string | null;
}

export interface StatusReport {
  externalId: string;
  externalThreadId: string | null;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  error: string | null;
}

export interface Api {
  connection: ConnectConnection;
  settings: ConnectSettings;
  /** Signed fetch: adds auth, refreshes an expired sign-in once, throws ApiError on non-2xx. */
  json<T>(path: string, init?: RequestInit): Promise<T>;
}

export interface Adapter {
  /** Turn a webhook body into messages to send. Anything else is ignored. */
  parse(body: unknown, settings: ConnectSettings): ExternalMessage[];
  /** Resolve attachments that arrive as ids rather than links. */
  resolveAttachments?(api: Api, m: ExternalMessage): Promise<ExternalMessage['attachments']>;
  /** Copy a message over. Null = nobody to attach it to, and that is fine. */
  push(api: Api, input: PushInput): Promise<PushResult | null>;
  /** Null = this status has no equivalent there. */
  report(api: Api, r: StatusReport): Promise<void>;
  /** Statuses worth reporting. */
  reports: readonly StatusReport['status'][];
}
