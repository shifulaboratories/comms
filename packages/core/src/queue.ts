import { Queue, type JobsOptions } from 'bullmq';
import { createRedis } from './redis.js';

// NOTE: BullMQ forbids ':' in queue names (it's the Redis key separator), so use hyphens.
export const QUEUE_NAMES = {
  inbound: 'comms-inbound',
  outbound: 'comms-outbound',
  attachments: 'comms-attachments',
  maintenance: 'comms-maintenance',
  ai: 'comms-ai',
  integrations: 'comms-integrations',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

// ---- Job payloads -----------------------------------------------------------

/** A raw BlueBubbles webhook/socket event handed to the inbound processor. */
export interface InboundJob {
  connectionId: string;
  type: string; // 'new-message' | 'updated-message' | 'typing-indicator' | …
  data: unknown; // the BlueBubbles event payload
  receivedAt: number;
}

/** Send a previously-persisted (queued) message out through the provider. */
export interface OutboundJob {
  messageId: string;
  conversationId: string;
  connectionId: string;
}

/** Download an attachment from the provider and store it in S3. */
export interface AttachmentJob {
  attachmentId: string;
  connectionId: string;
  providerAttachmentGuid: string;
}

export type MaintenanceJob =
  | { type: 'backfill'; connectionId: string; since?: number }
  | { type: 'heartbeat'; connectionId: string }
  | { type: 'unsnooze' }
  | { type: 'sla' }
  /** Delete + re-create the webhook (after a URL change or event-list change). */
  | { type: 'reregister'; connectionId: string }
  /** Pull contacts (names + avatars) from the Mac's address book. */
  | { type: 'contactSync'; connectionId: string }
  /** Reset blank names written before the empty-string fallthrough was fixed. */
  | { type: 'repairNames' }
  /** Attach contacts to conversations that never got one from a message handle. */
  | { type: 'repairContacts' }
  /** Scan recent outbound replies for broken promises ("I'll send it Friday"). */
  | { type: 'nudges' }
  /** Re-download attachments that never reached object storage. */
  | { type: 'retryAttachments' }
  /** One-time: classify conversations that predate the correspondent detector. */
  | { type: 'classifyExisting' }
  /** One-time: create the default split-inbox folders. */
  | { type: 'seedDefaultFolders' }
  /** Transcribe one stored voice memo now (the "Transcribe" button). */
  | { type: 'transcribe'; attachmentId: string }
  /** Transcribe recent voice memos that have no text yet. */
  | { type: 'transcribeBackfill' }
  /** Expand a campaign into recipients and queue its sends. */
  | { type: 'campaignSend'; campaignId: string }
  /** Start campaigns whose scheduled time has come. */
  | { type: 'campaignsDue' };

/**
 * Background AI work. `precompute` prepares the draft reply and catch-up
 * summary so both are already waiting when an agent opens the conversation —
 * the difference between "click and wait" and Tab-to-accept. `triage` keeps
 * the conversation's topic, sentiment and tags current.
 *
 * Both are queued per inbound message and both cost a model call, so both go
 * through {@link enqueueAiForConversation} rather than `enqueueAi` directly.
 */
export type AiJob =
  | { type: 'triage'; conversationId: string }
  | { type: 'precompute'; conversationId: string }
  /** Group active conversations into named bundles (Shortwave-style). */
  | { type: 'bundle' }
  /** Summarize finished sessions of one conversation and update what is known about the person. */
  | { type: 'memory'; conversationId: string }
  /** Find conversations with finished sessions not yet in memory, and queue them. */
  | { type: 'memorySweep' }
  /** Embed messages that have no vector yet (only when embeddings are configured). */
  | { type: 'embed' };

/** The AI jobs that are about one conversation, and so can be collapsed per thread. */
export type ConversationAiJob = Extract<AiJob, { conversationId: string }>;

/**
 * Apps and webhooks. Only ever queued when an admin has enabled an app or a
 * webhook endpoint (see `publishEvent`), so a default install never sees one.
 * Event payloads are typed in `@comms/plugin-sdk`; core keeps them opaque.
 */
export type IntegrationJob =
  /** A realtime event to turn into public events and fan out. */
  | { type: 'realtime'; event: unknown; at: number }
  /** Deliver one event to one webhook endpoint (retried with backoff). */
  | { type: 'deliver'; endpointId: string; event: unknown }
  /** Hand one event to one app's onEvent hook. */
  | { type: 'pluginEvent'; installationId: string; event: unknown }
  /** Upsert the contact in a CRM and log the conversation there. */
  | { type: 'crmLog'; installationId: string; conversationId: string }
  /** Pull changed contacts from every enabled CRM. */
  | { type: 'crmPull'; installationId?: string }
  /** Mirror a reply into its Slack or Teams thread once it has left; re-queued until it has. */
  | { type: 'chatMessage'; installationId: string; messageId: string; tries: number }
  /** Redraw a conversation's card in Slack or Teams. */
  | { type: 'chatRefresh'; installationId: string; conversationId: string }
  /** A verified webhook from an app's vendor (Calendly, Stripe…), to turn into timeline lines. */
  | {
      type: 'appWebhook';
      installationId: string;
      headers: Record<string, string>;
      body: string;
    }
  /** Re-register app webhooks whose address changed. */
  | { type: 'appWebhooksEnsure' }
  /** Trim old delivery logs and expired app storage. */
  | { type: 'prune' }
  /** An event from an outside inbox (GoHighLevel, HubSpot, Zendesk); typed in @comms/connect. */
  | { type: 'connectEvent'; event: unknown }
  /** A message changed: mirror it to connected outside inboxes, or report how it went. */
  | { type: 'connectMessage'; messageId: string }
  /** Tell an outside inbox that a message it asked for was refused. */
  | { type: 'connectReport'; linkId: string };

// ---- Queue singletons -------------------------------------------------------

const queues = new Map<string, Queue>();

function getQueue<T>(name: QueueName): Queue<T> {
  const existing = queues.get(name);
  if (existing) return existing as unknown as Queue<T>;
  const q = new Queue(name, {
    connection: createRedis(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 24 * 3600 },
    },
  });
  queues.set(name, q);
  return q as unknown as Queue<T>;
}

export const inboundQueue = () => getQueue<InboundJob>(QUEUE_NAMES.inbound);
export const outboundQueue = () => getQueue<OutboundJob>(QUEUE_NAMES.outbound);
export const attachmentsQueue = () => getQueue<AttachmentJob>(QUEUE_NAMES.attachments);
export const maintenanceQueue = () => getQueue<MaintenanceJob>(QUEUE_NAMES.maintenance);
export const aiQueue = () => getQueue<AiJob>(QUEUE_NAMES.ai);
export const integrationsQueue = () => getQueue<IntegrationJob>(QUEUE_NAMES.integrations);

export async function enqueueInbound(job: InboundJob, opts?: JobsOptions) {
  return inboundQueue().add('inbound', job, opts);
}

export async function enqueueOutbound(job: OutboundJob, opts?: JobsOptions) {
  // Hint ordering by conversation; true per-chat serialization is enforced by a
  // Redis lock in the worker processor.
  return outboundQueue().add('outbound', job, opts);
}

export async function enqueueAttachment(job: AttachmentJob, opts?: JobsOptions) {
  return attachmentsQueue().add('attachment', job, opts);
}

export async function enqueueMaintenance(job: MaintenanceJob, opts?: JobsOptions) {
  return maintenanceQueue().add('maintenance', job, opts);
}

export async function enqueueAi(job: AiJob, opts?: JobsOptions) {
  return aiQueue().add('ai', job, opts);
}

export async function enqueueIntegration(job: IntegrationJob, opts?: JobsOptions) {
  return integrationsQueue().add(job.type, job, opts);
}

/**
 * Queue AI work for one conversation, at most once per burst.
 *
 * Twelve messages arriving in a group chat inside a minute are one change in
 * the thread, not twelve — but each used to buy its own pair of model calls.
 * A delayed job under a per-conversation `jobId` collapses the burst: the
 * first message schedules the work, the rest are swallowed by BullMQ's
 * duplicate-id check, and the job that eventually runs reads the thread as it
 * stands once the typing has stopped.
 *
 * `removeOnComplete` is forced ON for exactly this reason. The queue's default
 * keeps finished jobs around for an hour, and a *completed* job still occupies
 * its id — so with the default a thread could be enriched once and then stay
 * silently stale for the rest of the hour. Deleting on completion frees the id
 * the moment the work is done.
 *
 * One narrow gap remains by design: a message that lands while the job is
 * already running is swallowed too, because the id is still taken. The
 * processor re-reads the thread when it starts, so it usually picks the
 * message up anyway, and the next inbound message re-arms the job regardless.
 */
export async function enqueueAiForConversation(
  job: ConversationAiJob,
  opts: {
    /** How long to let the thread settle before the job runs. */
    delayMs: number;
  },
) {
  return aiQueue().add('ai', job, {
    jobId: `${job.type}-${job.conversationId}`,
    delay: opts.delayMs,
    removeOnComplete: true,
    removeOnFail: true,
  });
}

export { Queue };
