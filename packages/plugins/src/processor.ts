import { enqueueIntegration, logger, type IntegrationJob } from '@comms/core';
import { getDb, lt, pluginStorage } from '@comms/db';
import type { CommsEvent } from '@comms/plugin-sdk';
import { handleEvent, mirrorMessage, reportRefusal } from './connect/index.js';
import {
  CHAT_JOB_OPTS,
  chatAdapter,
  isSetupError,
  mirrorEvent,
  mirrorOutbound,
  refreshThread,
} from './chat/mirror.js';
import { pullAllCrms, syncConversationToCrm } from './crm.js';
import { toPublicEvents, wants, type ForwardedRealtime } from './events.js';
import { ensureAppWebhooks, processAppWebhook } from './inbound.js';
import { clearError, getLoaded, loadEnabled, recordError, type LoadedPlugin } from './store.js';
import { deliverWebhook, endpointsFor, pruneDeliveries } from './webhooks.js';

const log = logger.child({ module: 'plugins.worker' });

/** The slice of a BullMQ Job the processor needs (keeps bullmq out of this package). */
export interface IntegrationJobLike {
  data: IntegrationJob;
  attemptsMade: number;
  opts: { attempts?: number };
}

/** Webhooks retry for ~40 minutes: 10s, 20s, 40s … */
const DELIVERY_OPTS = { attempts: 9, backoff: { type: 'exponential' as const, delay: 10_000 } };

/** Fan one public event out to webhook endpoints, event apps and CRMs. */
export async function fanOut(event: CommsEvent): Promise<void> {
  for (const ep of await endpointsFor(event.type)) {
    await enqueueIntegration({ type: 'deliver', endpointId: ep.id, event }, DELIVERY_OPTS);
  }
  for (const app of await loadEnabled('events')) {
    if (wants(app.plugin.manifest.events, event.type)) {
      await enqueueIntegration(
        { type: 'pluginEvent', installationId: app.installation.id, event },
        chatAdapter(app.plugin.manifest.id)
          ? CHAT_JOB_OPTS
          : { attempts: 4, backoff: { type: 'exponential', delay: 5000 } },
      );
    }
  }
  if (event.type === 'conversation.closed' && event.data.conversation) {
    for (const crm of await loadEnabled('crm')) {
      // Keyed per thread and delayed, so close → reopen → close in quick
      // succession logs once, after things settle.
      await enqueueIntegration(
        {
          type: 'crmLog',
          installationId: crm.installation.id,
          conversationId: event.data.conversation.id,
        },
        {
          jobId: `crmLog-${crm.installation.id}-${event.data.conversation.id}`,
          delay: 30_000,
          attempts: 5,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    }
  }
}

const lastTry = (job: IntegrationJobLike) => ({
  final: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
});

/** Run a chat job, showing problems on the app's card in Settings. */
async function runChat(
  installationId: string,
  fn: (l: LoadedPlugin) => Promise<string>,
): Promise<string> {
  const l = await getLoaded(installationId);
  if (!l?.installation.enabled) return 'skipped';
  try {
    const result = await fn(l);
    if (l.installation.lastError) await clearError(installationId);
    return result;
  } catch (err) {
    await recordError(installationId, err);
    if (isSetupError(err)) return `setup: ${err.message}`;
    throw err;
  }
}

export async function processIntegrationJob(job: IntegrationJobLike): Promise<unknown> {
  const data = job.data;
  switch (data.type) {
    case 'realtime': {
      const events = await toPublicEvents(data.event as ForwardedRealtime, new Date(data.at));
      for (const e of events) await fanOut(e);
      return { events: events.map((e) => e.type) };
    }
    case 'deliver': {
      const attempt = job.attemptsMade + 1;
      const final = attempt >= (job.opts.attempts ?? 1);
      return deliverWebhook(data.endpointId, data.event as CommsEvent, attempt, final);
    }
    case 'pluginEvent': {
      const l = await getLoaded(data.installationId);
      if (l && chatAdapter(l.plugin.manifest.id)) {
        return runChat(data.installationId, (chat) => mirrorEvent(chat, data.event as CommsEvent));
      }
      if (!l?.installation.enabled || !l.plugin.onEvent) return 'skipped';
      try {
        await l.plugin.onEvent(l.ctx, data.event as CommsEvent);
      } catch (err) {
        await recordError(l.installation.id, err); // shown on the app in settings
        throw err;
      }
      return 'ok';
    }
    case 'chatMessage':
      return runChat(data.installationId, (l) => mirrorOutbound(l, data.messageId, data.tries));
    case 'chatRefresh':
      return runChat(data.installationId, (l) => refreshThread(l, data.conversationId));
    case 'crmLog':
      return syncConversationToCrm(data.installationId, data.conversationId);
    case 'crmPull':
      await pullAllCrms(data.installationId);
      return 'ok';
    case 'appWebhook':
      return processAppWebhook(data.installationId, { headers: data.headers, body: data.body });
    case 'appWebhooksEnsure':
      await ensureAppWebhooks();
      return 'ok';
    case 'prune':
      await pruneDeliveries();
      await getDb().delete(pluginStorage).where(lt(pluginStorage.expiresAt, new Date()));
      return 'ok';
    case 'connectEvent':
      return handleEvent(data.event);
    case 'connectMessage':
      return mirrorMessage(data.messageId, lastTry(job));
    case 'connectReport':
      return reportRefusal(data.linkId, lastTry(job));
    default:
      log.warn({ job: data }, 'unknown integration job');
      return 'unknown';
  }
}
