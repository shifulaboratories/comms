import type { MacroActions } from '@comms/db';

/**
 * Pure planning for a macro's actions: what to change on the conversation, and
 * the human summary shown in the toast and the timeline. Kept apart from the
 * server action so it can be tested without a database.
 */

type Status = NonNullable<MacroActions['setStatus']>;
type Priority = NonNullable<MacroActions['setPriority']>;

export interface MacroConversationState {
  status: string;
  priority: string;
  assigneeId: string | null;
  tagIds: string[];
}

export interface MacroPlan {
  patch: {
    status?: Status;
    closedAt?: Date;
    nextResponseDueAt?: null;
    priority?: Priority;
    assigneeId?: string | null;
  };
  addTagIds: string[];
  removeTagIds: string[];
  summary: string[];
}

export function planMacroActions(
  actions: MacroActions | null | undefined,
  conv: MacroConversationState,
  actorId: string,
  now = new Date(),
): MacroPlan {
  const a = actions ?? {};
  const plan: MacroPlan = { patch: {}, addTagIds: [], removeTagIds: [], summary: [] };

  if (a.setStatus && a.setStatus !== conv.status) {
    plan.patch.status = a.setStatus;
    if (a.setStatus === 'closed') plan.patch.closedAt = now;
    if (a.setStatus !== 'open') plan.patch.nextResponseDueAt = null;
    plan.summary.push(`status → ${a.setStatus}`);
  }
  if (a.setPriority && a.setPriority !== conv.priority) {
    plan.patch.priority = a.setPriority;
    plan.summary.push(`priority → ${a.setPriority}`);
  }

  const assignee = a.assignToActor ? actorId : a.assignToUserId;
  if (assignee !== undefined && assignee !== conv.assigneeId) {
    plan.patch.assigneeId = assignee;
    plan.summary.push(
      assignee === null ? 'unassigned' : assignee === actorId ? 'assigned to you' : 'assigned',
    );
  }

  const has = new Set(conv.tagIds);
  // A tag listed in both is a configuration slip; adding wins, since that is
  // the visible, recoverable outcome.
  plan.addTagIds = [...new Set(a.addTagIds ?? [])].filter((t) => !has.has(t));
  const adding = new Set(plan.addTagIds);
  plan.removeTagIds = [...new Set(a.removeTagIds ?? [])].filter(
    (t) => has.has(t) && !adding.has(t) && !(a.addTagIds ?? []).includes(t),
  );
  if (plan.addTagIds.length > 0) plan.summary.push('tagged');
  if (plan.removeTagIds.length > 0) plan.summary.push('untagged');

  return plan;
}

/** Does this macro do anything besides insert text? */
export function macroHasActions(a: MacroActions | null | undefined): boolean {
  if (!a) return false;
  return Boolean(
    a.setStatus ||
    a.setPriority ||
    a.assignToActor ||
    a.assignToUserId !== undefined ||
    (a.addTagIds?.length ?? 0) > 0 ||
    (a.removeTagIds?.length ?? 0) > 0 ||
    a.sendNow,
  );
}

/**
 * Short, human description of a macro's actions for the picker and the
 * settings list: "Sends · Close · Tag ×2". Empty when it only inserts text.
 */
export function describeMacroActions(
  a: MacroActions | null | undefined,
  names: { agents?: Map<string, string>; tags?: Map<string, string> } = {},
): string[] {
  if (!a) return [];
  const out: string[] = [];
  if (a.sendNow) out.push('Sends');
  if (a.setStatus) out.push(cap(a.setStatus === 'closed' ? 'close' : a.setStatus));
  if (a.setPriority) out.push(`${cap(a.setPriority)} priority`);
  if (a.assignToActor) out.push('Assign to me');
  else if (a.assignToUserId === null) out.push('Unassign');
  else if (a.assignToUserId)
    out.push(`Assign to ${names.agents?.get(a.assignToUserId) ?? 'teammate'}`);
  const tagList = (ids: string[] | undefined) =>
    (ids ?? []).map((id) => names.tags?.get(id)).filter(Boolean) as string[];
  if ((a.addTagIds?.length ?? 0) > 0) {
    const named = tagList(a.addTagIds);
    out.push(
      named.length === a.addTagIds!.length
        ? `+${named.join(', +')}`
        : `Tag ×${a.addTagIds!.length}`,
    );
  }
  if ((a.removeTagIds?.length ?? 0) > 0) {
    const named = tagList(a.removeTagIds);
    out.push(
      named.length === a.removeTagIds!.length
        ? `−${named.join(', −')}`
        : `Untag ×${a.removeTagIds!.length}`,
    );
  }
  return out;
}

function cap(s: string): string {
  return s ? `${s[0]!.toUpperCase()}${s.slice(1)}` : s;
}

const STATUSES = new Set(['open', 'pending', 'snoozed', 'closed']);
const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);

/**
 * Validate actions coming from the settings form. Anything unknown is dropped
 * rather than stored, so a stale client can never write a shape the apply
 * step doesn't understand.
 */
export function sanitizeMacroActions(input: unknown): MacroActions {
  if (!input || typeof input !== 'object') return {};
  const i = input as Record<string, unknown>;
  const out: MacroActions = {};
  if (typeof i.setStatus === 'string' && STATUSES.has(i.setStatus) && i.setStatus !== 'snoozed')
    out.setStatus = i.setStatus as Status;
  if (typeof i.setPriority === 'string' && PRIORITIES.has(i.setPriority))
    out.setPriority = i.setPriority as Priority;
  if (i.assignToActor === true) out.assignToActor = true;
  else if (i.assignToUserId === null) out.assignToUserId = null;
  else if (typeof i.assignToUserId === 'string' && i.assignToUserId)
    out.assignToUserId = i.assignToUserId;
  const ids = (v: unknown) =>
    Array.isArray(v)
      ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x))]
      : [];
  const add = ids(i.addTagIds);
  const remove = ids(i.removeTagIds).filter((t) => !add.includes(t));
  if (add.length) out.addTagIds = add;
  if (remove.length) out.removeTagIds = remove;
  if (i.sendNow === true) out.sendNow = true;
  return out;
}

/**
 * Normalise a slash shortcut: "/Refund OK" → "refund-ok". Returns null for
 * nothing usable. The composer matches `/[\w-]*`, so anything else could never
 * be typed.
 */
export function normalizeMacroShortcut(raw: string | null | undefined): string | null {
  const s = (raw ?? '')
    .trim()
    .replace(/^\/+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]/g, '');
  return s ? s.slice(0, 32) : null;
}
