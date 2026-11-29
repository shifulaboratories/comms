import { decryptSecret, loadConfig, logger } from '@comms/core';

const log = logger.child({ module: 'alerts' });

/**
 * Post a connection alert to an incoming webhook (Slack, Discord, or anything
 * that accepts JSON). Slack reads `text`, Discord reads `content`; sending both
 * means one URL field works for either without asking which it is.
 *
 * Best effort with a short timeout: an alert channel that's down must never
 * hold up the heartbeat that noticed the outage.
 */
export async function postAlertWebhook(encryptedUrl: string | undefined, text: string) {
  if (!encryptedUrl) return;
  let url: string;
  try {
    url = decryptSecret(encryptedUrl, loadConfig().appSecret);
  } catch {
    log.warn('alert webhook URL could not be decrypted (APP_SECRET changed?)');
    return;
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, content: text }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) log.warn({ status: res.status }, 'alert webhook rejected the post');
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'alert webhook unreachable');
  }
}
