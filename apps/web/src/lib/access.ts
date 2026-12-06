/**
 * How much a connected app (Claude, ChatGPT, a script with a token) may do.
 *
 *   full    everything you can do in Comms, including messaging customers
 *   drafts  read, triage, tag, add notes and write drafts — but never send
 *           anything a customer sees. A person reviews and presses Send.
 *   read    look, never touch
 *
 * The level travels with the token (OAuth scope or the api_tokens row) and is
 * enforced twice: the MCP/REST layer hides and refuses tools above it, and
 * the server actions themselves refuse (see `assertWritable` and
 * `assertMayMessageCustomers` in lib/session.ts), so a tool added later can't
 * forget to check. Pure so it can be unit-tested without a server.
 */
export const ACCESS_LEVELS = ['full', 'drafts', 'read'] as const;
export type Access = (typeof ACCESS_LEVELS)[number];

export const ACCESS_LABEL: Record<Access, string> = {
  full: 'Full access',
  drafts: 'Drafts only',
  read: 'Read only',
};

export const ACCESS_BLURB: Record<Access, string> = {
  full: 'Can reply to customers as you, plus everything below.',
  drafts: 'Reads, triages, tags and writes drafts. A person presses Send.',
  read: 'Can look at conversations and contacts. Changes nothing.',
};

export function isAccess(v: unknown): v is Access {
  return typeof v === 'string' && (ACCESS_LEVELS as readonly string[]).includes(v);
}

/** OAuth scope tokens. Plain `comms` stays "full" so grants made before levels existed keep working. */
export const SCOPE_FOR_ACCESS: Record<Access, string> = {
  full: 'comms',
  drafts: 'comms:drafts',
  read: 'comms:read',
};

/** The access a granted scope string carries. Unknown or missing means full (legacy grants). */
export function accessFromScope(scope: string | null | undefined): Access {
  const parts = new Set((scope ?? '').split(/\s+/).filter(Boolean));
  if (parts.has(SCOPE_FOR_ACCESS.read)) return 'read';
  if (parts.has(SCOPE_FOR_ACCESS.drafts)) return 'drafts';
  return 'full';
}

/** The narrowest level a client asked for in its scope request, or null if it asked for none. */
export function requestedAccess(scope: string | null | undefined): Access | null {
  const parts = new Set((scope ?? '').split(/\s+/).filter(Boolean));
  if (parts.has(SCOPE_FOR_ACCESS.read)) return 'read';
  if (parts.has(SCOPE_FOR_ACCESS.drafts)) return 'drafts';
  return null;
}

/** What a tool needs, from its annotations and whether it can reach a customer. */
export interface ToolNeeds {
  annotations?: { readOnlyHint?: boolean };
  /** Sends something a customer sees (an iMessage, a reaction, a campaign). */
  reachesCustomer?: boolean;
}

export function toolAllowed(tool: ToolNeeds, access: Access): boolean {
  if (access === 'full') return true;
  if (access === 'read') return Boolean(tool.annotations?.readOnlyHint);
  return !tool.reachesCustomer;
}

export function refusalFor(access: Access): string {
  return access === 'read'
    ? 'This connection is read-only. Reconnect it with more access in Comms (Settings → API & MCP) to make changes.'
    : 'This connection can write drafts but not message customers. Save it as a draft with draft_reply and a teammate can send it, or reconnect with full access in Comms (Settings → API & MCP).';
}
