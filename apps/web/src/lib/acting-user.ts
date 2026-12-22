import { AsyncLocalStorage } from 'node:async_hooks';
import type { MessageOrigin } from '@comms/plugins';
import type { Access } from './access';

/**
 * Who a request acts as when it did NOT arrive with a browser session.
 *
 * API-token requests (the MCP endpoint) have no Auth.js cookie, so `auth()`
 * returns nothing for them. Rather than duplicate every server action behind a
 * second auth path, the token route resolves its user and runs the handler
 * inside `runAsUser`; the session helpers check this store first. Every
 * existing permission check, signature and audit attribution then applies to
 * the token exactly as it would to the person who minted it.
 */
export interface ActingUser {
  userId: string;
  /** How the request authenticated, for logs and attribution. */
  via: 'api_token' | 'oauth' | 'chat';
  tokenId: string;
  /** What the connection may do. Missing means full (older callers, tests). */
  access?: Access;
  /**
   * The Slack or Teams message being acted on. Recorded on what it sends, so
   * the reply isn't mirrored back into the thread it was typed in. Lives here
   * rather than in sendMessage's input, which browsers can fill in.
   */
  origin?: MessageOrigin;
}

const store = new AsyncLocalStorage<ActingUser>();

export function runAsUser<T>(actor: ActingUser, fn: () => Promise<T>): Promise<T> {
  return store.run(actor, fn);
}

export function getActingUser(): ActingUser | undefined {
  return store.getStore();
}
