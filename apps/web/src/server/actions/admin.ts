'use server';

import { revalidatePath } from 'next/cache';
import { hashPassword } from '@/server/password';
import { and, eq, ne, WILDCARD_PERMISSION } from '@comms/db';
import { users, tags, macros, roles, AGENT_ROLE_ID } from '@comms/db';
import { db } from '@/server/db';
import { requirePermission } from '@/lib/session';
import { getOrgSettings, setSetting } from '@/server/settings';
import { SLA_PRIORITIES, type SlaSettings, type AssignmentSettings } from '@comms/core';
import { macroHasActions, normalizeMacroShortcut, sanitizeMacroActions } from '@/lib/macro-actions';

export type ActionResult = { ok: true } | { ok: false; error: string };

export async function createTeammate(input: {
  name: string;
  email: string;
  password: string;
  roleId?: string;
}): Promise<ActionResult> {
  const caller = await requirePermission('users.manage');
  const email = input.email.trim().toLowerCase();
  if (!email.includes('@')) return { ok: false, error: 'Enter a valid email.' };
  if (input.password.length < 8) return { ok: false, error: 'Password must be 8+ characters.' };

  const roleId = input.roleId ?? AGENT_ROLE_ID;
  const role = await db.query.roles.findFirst({ where: eq(roles.id, roleId) });
  if (!role) return { ok: false, error: 'Pick a valid role.' };
  // Only an owner can create another owner — same rule as reassignment.
  if (
    role.permissions.includes(WILDCARD_PERMISSION) &&
    !caller.permissions.includes(WILDCARD_PERMISSION)
  ) {
    return { ok: false, error: 'Only an owner can grant the Owner role.' };
  }

  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) return { ok: false, error: 'A user with that email already exists.' };

  await db.insert(users).values({
    name: input.name.trim() || email,
    email,
    hashedPassword: await hashPassword(input.password),
    roleId,
    status: 'active',
    emailVerified: new Date(),
  });
  revalidatePath('/settings/team');
  return { ok: true };
}

export async function createTag(input: { name: string; color: string }): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Tag name is required.' };
  await db
    .insert(tags)
    .values({ name, color: input.color || '#71717a' })
    .onConflictDoNothing();
  revalidatePath('/settings/tags');
  return { ok: true };
}

export async function deleteTag(id: string): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  await db.delete(tags).where(eq(tags.id, id));
  revalidatePath('/settings/tags');
  return { ok: true };
}

export interface MacroInput {
  name: string;
  body: string;
  shortcut?: string | null;
  actions?: unknown;
}

/** Shared validation for create and edit. */
async function macroValues(input: MacroInput, excludeId?: string) {
  const name = input.name.trim();
  if (!name) return { error: 'Macro name is required.' } as const;
  const actions = sanitizeMacroActions(input.actions);
  if (!input.body.trim() && !macroHasActions(actions))
    return { error: 'Give the macro a message, an action, or both.' } as const;
  if (actions.sendNow && !input.body.trim())
    return { error: 'A macro that sends needs a message to send.' } as const;
  const shortcut = normalizeMacroShortcut(input.shortcut);
  if (shortcut) {
    const clash = await db.query.macros.findFirst({
      where: excludeId
        ? and(eq(macros.shortcut, shortcut), ne(macros.id, excludeId))
        : eq(macros.shortcut, shortcut),
      columns: { name: true },
    });
    if (clash) return { error: `/${shortcut} is already used by "${clash.name}".` } as const;
  }
  return { values: { name, body: input.body, shortcut, actions } } as const;
}

export async function createMacro(input: MacroInput): Promise<ActionResult> {
  const admin = await requirePermission('workspace.manage');
  const v = await macroValues(input);
  if ('error' in v) return { ok: false, error: v.error! };
  await db.insert(macros).values({ ...v.values, createdByUserId: admin.id });
  revalidatePath('/settings/macros');
  return { ok: true };
}

export async function updateMacro(id: string, input: MacroInput): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  const v = await macroValues(input, id);
  if ('error' in v) return { ok: false, error: v.error! };
  await db.update(macros).set(v.values).where(eq(macros.id, id));
  revalidatePath('/settings/macros');
  return { ok: true };
}

export async function deleteMacro(id: string): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  await db.delete(macros).where(eq(macros.id, id));
  revalidatePath('/settings/macros');
  return { ok: true };
}

export async function updateOrgName(orgName: string): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  const current = await getOrgSettings();
  await setSetting('org', { ...current, orgName: orgName.trim() || 'Comms' });
  revalidatePath('/settings/workspace');
  return { ok: true };
}

/**
 * Workspace-level switch for the whole signature mechanism. Off means no
 * signature is ever appended, regardless of what people have configured —
 * the one-stop opt-out for teams that find signatures noisy over iMessage.
 */
export async function updateSignatureSettings(input: { enabled: boolean }): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  await setSetting('signatures', { enabled: Boolean(input.enabled) });
  revalidatePath('/settings/workspace');
  return { ok: true };
}

export async function updateSlaSettings(input: SlaSettings): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  const mins = (n: unknown) =>
    typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
  const byPriority: NonNullable<SlaSettings['byPriority']> = {};
  for (const p of SLA_PRIORITIES) {
    const t = input.byPriority?.[p];
    const first = mins(t?.firstResponseMinutes);
    const next = mins(t?.nextResponseMinutes);
    if (first || next) byPriority[p] = { firstResponseMinutes: first, nextResponseMinutes: next };
  }
  await setSetting('sla', {
    firstResponseMinutes: mins(input.firstResponseMinutes),
    nextResponseMinutes: mins(input.nextResponseMinutes),
    byPriority,
    businessHoursOnly: Boolean(input.businessHoursOnly),
    warnBeforeMinutes: mins(input.warnBeforeMinutes),
  } satisfies SlaSettings);
  revalidatePath('/settings/workspace');
  revalidatePath('/inbox', 'layout');
  return { ok: true };
}

/** Assignment rules (optional feature): capacity cap and reassign-on-breach. */
export async function updateAssignmentSettings(input: AssignmentSettings): Promise<ActionResult> {
  await requirePermission('workspace.manage');
  const cap = input.maxOpenPerAgent;
  await setSetting('assignment', {
    maxOpenPerAgent:
      typeof cap === 'number' && Number.isFinite(cap) && cap > 0 ? Math.round(cap) : undefined,
    reassignOnBreach: Boolean(input.reassignOnBreach),
  } satisfies AssignmentSettings);
  revalidatePath('/settings/workspace');
  return { ok: true };
}
