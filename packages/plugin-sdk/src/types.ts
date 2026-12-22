/**
 * The public contract between Comms and an app (plugin).
 *
 * Everything here is plain data so the same plugin runs in two places:
 *
 *  - **in-process**: a self-hosted Comms loads the module and calls it directly;
 *  - **remote**: the plugin runs on the author's own server (Cloudflare
 *    Workers, Vercel, a Mac Mini…) and Comms calls it over signed HTTPS. Any
 *    Comms deployment can install a remote plugin from its manifest URL.
 *
 * Nothing in this file may import from Comms internals: this package is what
 * third parties depend on, and it has no runtime dependencies at all.
 */

// ---- Manifest -----------------------------------------------------------------

/** What a plugin can do. Comms only calls the hooks a plugin declares. */
export type PluginCapability =
  /** Show cards about the person in the conversation sidebar (and give the AI context). */
  | 'lookup'
  /** Two-way contact sync with a CRM, plus logging conversations to it. */
  | 'crm'
  /** Receive Comms events (new messages, status changes…). */
  | 'events'
  /** Buttons in the composer or on a conversation that run the plugin's code ("Send payment link"). */
  | 'actions'
  /** Receive the vendor's own webhooks. Only for apps that run inside Comms. */
  | 'webhooks'
  /** Say when the team is busy, for "Offer times". Only for apps that run inside Comms. */
  | 'calendar';

export type PluginCategory = 'commerce' | 'payments' | 'crm' | 'support' | 'productivity' | 'other';

export type SettingFieldType = 'text' | 'secret' | 'url' | 'number' | 'boolean' | 'select';

/** One field on the plugin's settings form. Secrets are encrypted at rest and never sent back to the browser. */
export interface SettingField {
  key: string;
  label: string;
  type: SettingFieldType;
  required?: boolean;
  placeholder?: string;
  /** One line under the field: where to find the value. */
  help?: string;
  /** For `select`. */
  options?: { value: string; label: string }[];
  default?: string | number | boolean;
}

export interface PluginManifest {
  /** Stable, unique id: lowercase letters, digits and dashes (e.g. "acme-orders"). */
  id: string;
  name: string;
  /** Semver of the plugin itself. */
  version: string;
  /** One sentence, shown on the catalogue card. */
  description: string;
  author?: string;
  homepage?: string;
  /** The vendor's domain, used for the icon (favicon) on the catalogue card. */
  domain?: string;
  /** An explicit icon URL, preferred over `domain` when given. */
  iconUrl?: string;
  category: PluginCategory;
  capabilities: PluginCapability[];
  settings: SettingField[];
  /** Events the plugin wants (only with the `events` capability). */
  events?: CommsEventType[];
  /** Buttons the plugin adds (only with the `actions` capability). */
  actions?: PluginActionDefinition[];
  /**
   * For remote plugins: the HTTPS endpoint Comms POSTs to. Omit for plugins
   * that run inside Comms.
   */
  remote?: { url: string };
}

// ---- Actions ------------------------------------------------------------------------

/**
 * Where an action's button shows:
 *  - `composer`: in the reply box's apps menu; the usual result is text to insert
 *    ("Here's your payment link: …") that the teammate reviews before sending.
 *  - `conversation`: in the conversation header's apps menu; the usual result is
 *    a note on the thread or a toast ("Deal created in Pipedrive").
 */
export type ActionPlacement = 'composer' | 'conversation';

export interface PluginActionDefinition {
  /** Unique within the plugin: lowercase letters, digits and dashes. */
  id: string;
  /** Button label, a short verb phrase ("Send payment link"). */
  label: string;
  /** One sentence shown as the tooltip and to the AI. */
  description?: string;
  placement: ActionPlacement;
  /**
   * Fields the teammate fills in before it runs (amount, product…). Same
   * shape as settings fields; `secret` is not allowed here.
   */
  inputs?: SettingField[];
}

/** What Comms passes to `runAction`. */
export interface ActionRequest {
  actionId: string;
  /** The person in the conversation. */
  subject: Subject;
  conversationId: string | null;
  /** The values typed into the action's `inputs`. */
  input: SettingsValues;
  /** The teammate who pressed the button. */
  user: { id: string; name: string | null; email: string } | null;
}

/**
 * What an action returns. Comms never sends a message to the customer on an
 * action's behalf: `insertText` lands in the composer for a person to send.
 */
export interface ActionResult {
  /** Text to put in the composer (composer actions). */
  insertText?: string;
  /** An internal note to add to the conversation. */
  note?: string;
  /** Cards to show in the result panel. */
  cards?: Card[];
  /** A short confirmation line ("Payment link created"). */
  toast?: string;
}

/**
 * Throw this from `runAction` when the teammate typed something that can't
 * work. They see the message; the app isn't marked as broken over it.
 */
export class ActionInputError extends Error {
  override readonly name = 'ActionInputError';
}

// ---- Who a lookup is about ------------------------------------------------------

/** The person a lookup or sync is about, as Comms knows them. */
export interface Subject {
  contactId: string | null;
  name: string | null;
  company: string | null;
  /** Lowercased email addresses. */
  emails: string[];
  /** Phone numbers in +E.164-ish form (`+15551234567`). */
  phones: string[];
  /** The conversation the agent is looking at, when there is one. */
  conversationId?: string | null;
}

// ---- Lookup cards -----------------------------------------------------------------

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export interface CardField {
  label: string;
  value: string;
  href?: string;
}

export interface CardItem {
  title: string;
  subtitle?: string;
  /** Right-aligned detail, e.g. an amount. */
  meta?: string;
  href?: string;
  badge?: { label: string; tone?: Tone };
}

/**
 * A card in the conversation sidebar. Comms renders it with its own UI, so a
 * plugin never ships HTML: titles, key/value fields and a short list cover
 * customers, orders, subscriptions, deals and tickets alike.
 */
export interface Card {
  title: string;
  subtitle?: string;
  /** "Open in <vendor>" link for the whole card. */
  url?: string;
  badge?: { label: string; tone?: Tone };
  fields?: CardField[];
  /** A heading for `items`, e.g. "Recent orders". */
  itemsTitle?: string;
  items?: CardItem[];
}

export interface LookupResult {
  cards: Card[];
  /**
   * One or two plain sentences for the AI ("Customer since 2023, 14 orders,
   * last order #1042 shipped Nov 3"). Drafts and autopilot read this; agents
   * read the cards. Omit and Comms derives one from the cards.
   */
  summary?: string;
}

// ---- CRM sync ---------------------------------------------------------------------

/** A person as the CRM knows them. */
export interface CrmContact {
  externalId: string;
  url?: string;
  name?: string | null;
  company?: string | null;
  emails: string[];
  phones: string[];
  /** ISO timestamp of the CRM's last change. */
  updatedAt?: string;
}

/** A finished (or ongoing) conversation, flattened for a CRM timeline. */
export interface ConversationLog {
  conversationId: string;
  /** Human-facing number (#123). */
  number: number | null;
  subject: string;
  status: string;
  /** Link back into Comms. */
  url: string | null;
  startedAt: string;
  endedAt: string;
  /** How the person was reached: "imessage", "whatsapp", "linkedin"… */
  channel?: string;
  messages: {
    at: string;
    direction: 'inbound' | 'outbound' | 'note';
    author: string;
    text: string;
  }[];
}

export interface CrmSync {
  /** Find the person in the CRM by email/phone, creating them if missing. */
  upsertContact(
    ctx: PluginContext,
    subject: Subject,
  ): Promise<{ externalId: string; url?: string; created: boolean }>;
  /** Record a conversation on the CRM contact's timeline (a note, task or activity). */
  logConversation?(ctx: PluginContext, externalId: string, log: ConversationLog): Promise<void>;
  /**
   * Contacts changed in the CRM since `cursor` (null on the first run). Comms
   * updates the matching people (by email/phone) and stores the new cursor.
   */
  pullContacts?(
    ctx: PluginContext,
    cursor: string | null,
  ): Promise<{ contacts: CrmContact[]; cursor: string | null; hasMore?: boolean }>;
  /**
   * For CRMs whose API can't answer "what changed since": the current state of
   * these records (at most 100 ids per call). Comms asks about the people it
   * has already linked and works out what changed. In-process apps only, and
   * only used when `pullContacts` is absent.
   */
  getContacts?(ctx: PluginContext, externalIds: string[]): Promise<CrmContact[]>;
}

// ---- Events -------------------------------------------------------------------------

export const COMMS_EVENT_TYPES = [
  'message.received',
  'message.sent',
  /** An outbound message could not be delivered. */
  'message.failed',
  'conversation.created',
  'conversation.updated',
  'conversation.closed',
  /** Someone was assigned (or the conversation was unassigned: `assignee` is null). */
  'conversation.assigned',
  /** One or more tags were added; `changes.tags.added` lists them. */
  'conversation.tagged',
  /** A teammate added an internal note. */
  'note.created',
  'contact.created',
  'contact.updated',
] as const;

export type CommsEventType = (typeof COMMS_EVENT_TYPES)[number];

export interface ContactPayload {
  id: string;
  name: string | null;
  company: string | null;
  emails: string[];
  phones: string[];
  attributes: Record<string, string>;
}

export interface ConversationPayload {
  id: string;
  number: number | null;
  url: string | null;
  status: string;
  priority: string;
  inboxId: string;
  isGroup: boolean;
  title: string | null;
  assignee: { id: string; name: string | null; email: string } | null;
  tags: string[];
  contact: ContactPayload | null;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface MessagePayload {
  id: string;
  conversationId: string;
  direction: 'inbound' | 'outbound';
  text: string | null;
  /** The teammate who sent it (outbound only). */
  sender: { id: string; name: string | null } | null;
  attachments: { id: string; filename: string | null; mimeType: string | null }[];
  createdAt: string;
  /** Delivery status (sent, delivered, read, failed…). */
  status?: string;
  /** Why it failed (message.failed only). */
  error?: string | null;
}

/**
 * An event as delivered to plugins and to webhook endpoints. Same shape in
 * both places, so a webhook consumer can be promoted to a plugin unchanged.
 */
export interface CommsEvent {
  /** Unique per event; use it to de-duplicate retries. */
  id: string;
  type: CommsEventType;
  createdAt: string;
  data: {
    conversation?: ConversationPayload;
    message?: MessagePayload;
    contact?: ContactPayload;
    /**
     * For conversation.updated/assigned/tagged and contact.updated: the fields
     * that changed, with their previous values. conversation.tagged also has
     * `changes.tags.added`.
     */
    changes?: Record<string, { from: unknown; to: unknown; added?: string[] }>;
  };
}

// ---- Runtime context ---------------------------------------------------------------

/** Small per-installation key/value store (tokens, cursors, caches). */
export interface PluginStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** `ttlSeconds` expires the value; omit to keep it. */
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface PluginLogger {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export type SettingsValues = Record<string, string | number | boolean | undefined>;

export interface PluginContext<S extends SettingsValues = SettingsValues> {
  /** The admin's settings for this installation, secrets decrypted. */
  settings: S;
  /** `fetch` with a timeout applied. Use it rather than the global so calls can be cancelled. */
  fetch: typeof fetch;
  storage: PluginStorage;
  log: PluginLogger;
  /** Public URL of this Comms instance, for links back. */
  appUrl: string | null;
}

// ---- Inbound webhooks ----------------------------------------------------------------

/** A request the vendor sent to this installation's webhook address. */
export interface InboundRequest {
  /** Lowercased header names. */
  headers: Record<string, string>;
  /** The raw body, exactly as received (signatures are computed over it). */
  body: string;
}

/**
 * Something that happened at the vendor, to show in the right conversation:
 * a booking, a payment, an order. Comms finds the conversation, writes the
 * line, tells the assignee and looks after the reminder.
 */
export interface InboundUpdate {
  /** Unique per happening. The same key is only ever shown once, however often the vendor retries. */
  dedupeKey: string;
  /**
   * The booking, order or payment this is about. Later updates with the same
   * key land in the same conversation as the first.
   */
  key: string;
  /** The key this one replaces (a rescheduled booking). Its pending reminder is withdrawn. */
  previousKey?: string;
  /** A token from `threadRef()`, carried through the vendor in a link. The surest match. */
  ref?: string | null;
  /** Otherwise the most recent conversation with someone at one of these addresses. */
  emails?: string[];
  phones?: string[];
  /** The line in the timeline. Omit for housekeeping, e.g. only withdrawing a reminder. */
  text?: string;
  /** Text the customer at this time. `null` withdraws the pending one. */
  reminder?: { at: string; text: string; expiresAt: string } | null;
}

export interface PluginWebhooks<S extends SettingsValues = SettingsValues> {
  /** False while the admin's settings leave webhooks off; nothing is registered then. */
  enabled?(ctx: PluginContext<S>): boolean;
  /**
   * Register `url` with the vendor. `secret` is a random value Comms made for
   * signing; return `signingSecret` when the vendor insists on its own.
   * Called again whenever the address or the settings change, so it should
   * replace an earlier registration rather than add a second one.
   */
  connect(
    ctx: PluginContext<S>,
    opts: { url: string; secret: string },
  ): Promise<{ signingSecret?: string } | void>;
  /** Remove the registration (app disabled or uninstalled). Best effort. */
  disconnect?(ctx: PluginContext<S>): Promise<void>;
  /** Is this request really from the vendor? Anything else is refused. */
  verify(ctx: PluginContext<S>, req: InboundRequest, secret: string): Promise<boolean> | boolean;
  handle(ctx: PluginContext<S>, req: InboundRequest): Promise<InboundUpdate[]> | InboundUpdate[];
}

// ---- Calendar ------------------------------------------------------------------------

export interface BusyInterval {
  start: string;
  end: string;
}

// ---- The plugin itself --------------------------------------------------------------

export interface CommsPlugin<S extends SettingsValues = SettingsValues> {
  manifest: PluginManifest;
  /** Called by "Test connection" in settings. Throw or return ok:false with a message. */
  test?(ctx: PluginContext<S>): Promise<{ ok: boolean; message?: string }>;
  /** `lookup` capability. Return `{ cards: [] }` when the person isn't found. */
  lookup?(ctx: PluginContext<S>, subject: Subject): Promise<LookupResult>;
  /** `crm` capability. */
  crm?: CrmSync;
  /** `events` capability. */
  onEvent?(ctx: PluginContext<S>, event: CommsEvent): Promise<void>;
  /** `actions` capability: run one of `manifest.actions`. */
  runAction?(ctx: PluginContext<S>, request: ActionRequest): Promise<ActionResult>;
  /** `webhooks` capability. */
  webhooks?: PluginWebhooks<S>;
  /** `calendar` capability: when nobody can take a meeting between `from` and `to`. */
  busy?(
    ctx: PluginContext<S>,
    range: { from: string; to: string; userEmail: string | null },
  ): Promise<BusyInterval[]>;
}

// ---- Remote protocol ---------------------------------------------------------------

/**
 * The body Comms POSTs to a remote plugin. Every request carries a
 * `Comms-Signature` header (see `verifySignature`) made with the secret
 * shown once when the plugin was installed.
 */
export type RemoteRequest =
  | { type: 'test'; settings: SettingsValues }
  | { type: 'lookup'; settings: SettingsValues; subject: Subject }
  | { type: 'event'; settings: SettingsValues; event: CommsEvent }
  | { type: 'crm.upsertContact'; settings: SettingsValues; subject: Subject }
  | {
      type: 'crm.logConversation';
      settings: SettingsValues;
      externalId: string;
      log: ConversationLog;
    }
  | { type: 'crm.pullContacts'; settings: SettingsValues; cursor: string | null }
  | { type: 'action'; settings: SettingsValues; request: ActionRequest };
