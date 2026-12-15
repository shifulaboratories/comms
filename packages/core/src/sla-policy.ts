/**
 * Pure rules for SLA policies and auto-assignment, shared by the worker
 * (which arms clocks, warns and assigns) and the web app (which shows them).
 *
 * Nothing here touches the database or the clock on its own: every function
 * takes `now` and its inputs, so the rules can be tested exactly.
 */

export type SlaPriority = 'low' | 'normal' | 'high' | 'urgent';

export const SLA_PRIORITIES: readonly SlaPriority[] = ['urgent', 'high', 'normal', 'low'];

export interface SlaTargets {
  /** Minutes allowed for the very first reply on a conversation. */
  firstResponseMinutes?: number;
  /** Minutes allowed for every later reply. */
  nextResponseMinutes?: number;
}

/**
 * The `sla` workspace setting. The two top-level targets are the original
 * (always-on) SLA; everything below them only applies while the SLA policies
 * optional feature is on.
 */
export interface SlaSettings extends SlaTargets {
  /** Per-priority overrides. A priority left blank uses the defaults above. */
  byPriority?: Partial<Record<SlaPriority, SlaTargets>>;
  /** Count only minutes inside the workspace business hours. */
  businessHoursOnly?: boolean;
  /** Warn the assignee this many minutes before a response is due. */
  warnBeforeMinutes?: number;
}

/** Same shape as the workspace `business_hours` setting. */
export interface SlaBusinessHours {
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  startMinutes: number;
  endMinutes: number;
  timezone?: string;
}

const positive = (n: unknown): number | undefined =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined;

/**
 * The targets that apply to a conversation of this priority. With policies
 * off, only the workspace-wide targets count; with them on, a per-priority
 * target wins field by field.
 */
export function resolveSlaTargets(
  settings: SlaSettings | null | undefined,
  priority: SlaPriority,
  policiesOn: boolean,
): SlaTargets {
  const s = settings ?? {};
  const base: SlaTargets = {
    firstResponseMinutes: positive(s.firstResponseMinutes),
    nextResponseMinutes: positive(s.nextResponseMinutes),
  };
  if (!policiesOn) return base;
  const over = s.byPriority?.[priority] ?? {};
  return {
    firstResponseMinutes: positive(over.firstResponseMinutes) ?? base.firstResponseMinutes,
    nextResponseMinutes: positive(over.nextResponseMinutes) ?? base.nextResponseMinutes,
  };
}

/**
 * How many minutes the clock gets for the reply that is owed now: the first
 * response target until the conversation has ever been answered (falling back
 * to the next-response target), then the next-response target.
 */
export function minutesForReply(targets: SlaTargets, answeredBefore: boolean): number | undefined {
  if (!answeredBefore) return targets.firstResponseMinutes ?? targets.nextResponseMinutes;
  return targets.nextResponseMinutes;
}

const DAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function wallClock(
  at: Date,
  fmt: Intl.DateTimeFormat | null,
): { day: number; minutes: number; seconds: number } {
  if (!fmt) {
    return {
      day: at.getDay(),
      minutes: at.getHours() * 60 + at.getMinutes(),
      seconds: at.getSeconds() + at.getMilliseconds() / 1000,
    };
  }
  const parts = Object.fromEntries(fmt.formatToParts(at).map((p) => [p.type, p.value]));
  return {
    day: DAY_INDEX[String(parts.weekday)] ?? at.getDay(),
    minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
    seconds: at.getUTCSeconds() + at.getUTCMilliseconds() / 1000,
  };
}

function formatterFor(timezone: string | undefined): Intl.DateTimeFormat | null {
  if (!timezone) return null;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    });
  } catch {
    return null; // Unknown zone: fall back to the server's local time.
  }
}

/**
 * `start` plus `minutes` of business time: the clock only runs inside the
 * configured days and hours. Hours that can never be open (no days, or a
 * start at or after the end) fall back to plain wall time, so a broken
 * setting can never produce a due date that never comes.
 */
export function addBusinessMinutes(start: Date, minutes: number, hours: SlaBusinessHours): Date {
  const plain = new Date(start.getTime() + minutes * 60_000);
  if (minutes <= 0) return new Date(start);
  if (!hours.days.length || hours.startMinutes >= hours.endMinutes) return plain;

  const fmt = formatterFor(hours.timezone);
  let t = start.getTime();
  let remaining = minutes;
  // A safety net, not a limit anyone should reach: a year of steps.
  for (let guard = 0; guard < 5000 && remaining > 0; guard++) {
    const { day, minutes: m, seconds } = wallClock(new Date(t), fmt);
    const open = hours.days.includes(day) && m >= hours.startMinutes && m < hours.endMinutes;
    if (open) {
      // Run the clock to the end of today's window or until it is used up.
      const left = hours.endMinutes - m - seconds / 60;
      const take = Math.min(remaining, left);
      t += take * 60_000;
      remaining -= take;
    } else {
      // Skip ahead to the next opening: today's start, or the next midnight.
      const skip =
        hours.days.includes(day) && m < hours.startMinutes
          ? hours.startMinutes - m - seconds / 60
          : 24 * 60 - m - seconds / 60;
      t += Math.max(skip, 1 / 60) * 60_000;
    }
  }
  return remaining > 0 ? plain : new Date(Math.round(t));
}

/**
 * When the reply owed now is due, or null when there is no target. Business
 * hours only stretch the clock while SLA policies are on.
 */
export function computeResponseDue(input: {
  now: Date;
  targets: SlaTargets;
  answeredBefore: boolean;
  businessHours?: SlaBusinessHours | null;
}): Date | null {
  const minutes = minutesForReply(input.targets, input.answeredBefore);
  if (!minutes) return null;
  return input.businessHours
    ? addBusinessMinutes(input.now, minutes, input.businessHours)
    : new Date(input.now.getTime() + minutes * 60_000);
}

/** Inside the warning window: not yet due, but due within `warnBeforeMinutes`. */
export function isSlaAtRisk(
  due: Date | string | null | undefined,
  warnBeforeMinutes: number | null | undefined,
  now = new Date(),
): boolean {
  if (!due || !warnBeforeMinutes || warnBeforeMinutes <= 0) return false;
  const d = new Date(due).getTime();
  return d > now.getTime() && d - now.getTime() <= warnBeforeMinutes * 60_000;
}

// ---- Auto-assignment ------------------------------------------------------

/** The `assignment` workspace setting (used while assignment rules are on). */
export interface AssignmentSettings {
  /** Nobody is given a new conversation while they own this many open ones. */
  maxOpenPerAgent?: number;
  /** When a response SLA is breached, hand the conversation to someone else. */
  reassignOnBreach?: boolean;
}

export interface AssignCandidate {
  id: string;
  name: string | null;
  /** False when the person has paused new assignments for themselves. */
  available?: boolean;
}

/**
 * Pick who gets a conversation.
 *
 * `agents` must be in a stable order. `cursor` is a monotonically increasing
 * round-robin counter (1 for the first assignment); round robin starts at its
 * slot and walks forward past anyone who can't take work right now.
 * Least busy takes the lowest open count, roster order breaking ties.
 * Returns null when nobody is eligible.
 */
export function pickAssignee<T extends AssignCandidate>(input: {
  agents: readonly T[];
  strategy: 'round_robin' | 'least_busy';
  cursor?: number;
  loads?: ReadonlyMap<string, number>;
  maxOpenPerAgent?: number;
  exclude?: ReadonlySet<string> | readonly string[];
}): T | null {
  const { agents, strategy } = input;
  const exclude = new Set(input.exclude ?? []);
  const loads = input.loads ?? new Map<string, number>();
  const cap = positive(input.maxOpenPerAgent);
  const eligible = (a: T) =>
    a.available !== false &&
    !exclude.has(a.id) &&
    (cap === undefined || (loads.get(a.id) ?? 0) < cap);

  if (agents.length === 0) return null;

  if (strategy === 'least_busy') {
    let best: T | null = null;
    let min = Infinity;
    for (const a of agents) {
      if (!eligible(a)) continue;
      const l = loads.get(a.id) ?? 0;
      if (l < min) {
        min = l;
        best = a;
      }
    }
    return best;
  }

  const n = agents.length;
  const start = ((((input.cursor ?? 1) - 1) % n) + n) % n;
  for (let i = 0; i < n; i++) {
    const a = agents[(start + i) % n]!;
    if (eligible(a)) return a;
  }
  return null;
}
