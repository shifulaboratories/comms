'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import bcrypt from 'bcryptjs';
import { and, desc, eq, isNull, WILDCARD_PERMISSION } from '@comms/db';
import { invites, roles, users, AGENT_ROLE_ID } from '@comms/db';
import { db } from '@/server/db';
import { requirePermission } from '@/lib/session';
import { publicBaseUrl } from '@/server/public-url';
import { getOrgSettings } from '@/server/settings';
import { INVITE_TTL_DAYS, inviteMessage, inviteState, joinBaseUrl } from '@/lib/invite-message';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function linkFor(token: string): Promise<string> {
  const base = joinBaseUrl(await publicBaseUrl(), process.env.COMMS_LAN_URL);
  return `${base}/join/${token}`;
}

/**
 * Invite someone by link: they pick their own name and password, so the
 * admin never handles it. Re-inviting an email replaces its earlier link.
 */
export async function createInvite(input: {
  email: string;
  roleId?: string;
}): Promise<Result<{ link: string; message: string }>> {
  const caller = await requirePermission('users.manage');
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return { ok: false, error: 'Enter a valid email.' };

  const roleId = input.roleId || AGENT_ROLE_ID;
  const role = await db.query.roles.findFirst({ where: eq(roles.id, roleId) });
  if (!role) return { ok: false, error: 'Pick a valid role.' };
  if (
    role.permissions.includes(WILDCARD_PERMISSION) &&
    !caller.permissions.includes(WILDCARD_PERMISSION)
  ) {
    return { ok: false, error: 'Only an owner can grant the Owner role.' };
  }
  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) return { ok: false, error: 'Someone with that email is already on the team.' };

  await db
    .update(invites)
    .set({ revoked: true })
    .where(and(eq(invites.email, email), isNull(invites.acceptedAt)));

  const token = randomBytes(24).toString('base64url');
  await db.insert(invites).values({
    email,
    roleId,
    token,
    invitedByUserId: caller.id,
    expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
  });

  const link = await linkFor(token);
  const org = await getOrgSettings();
  revalidatePath('/settings/team');
  return {
    ok: true,
    link,
    message: inviteMessage({
      workspace: org.orgName || 'Comms',
      link,
      inviter: caller.name ?? undefined,
    }),
  };
}

export async function revokeInvite(id: string): Promise<Result> {
  await requirePermission('users.manage');
  await db.update(invites).set({ revoked: true }).where(eq(invites.id, id));
  revalidatePath('/settings/team');
  return { ok: true };
}

/** Pending invites for the People page, newest first, with their links. */
export async function listPendingInvites() {
  await requirePermission('users.manage');
  const rows = await db.select().from(invites).orderBy(desc(invites.createdAt)).limit(100);
  const pending = rows.filter((r) => inviteState(r) === 'pending');
  const org = await getOrgSettings();
  return Promise.all(
    pending.map(async (r) => {
      const link = await linkFor(r.token);
      return {
        id: r.id,
        email: r.email,
        expiresAt: r.expiresAt.toISOString(),
        link,
        message: inviteMessage({ workspace: org.orgName || 'Comms', link }),
      };
    }),
  );
}

/**
 * The join page's form. Anyone holding a valid link may use it once; the
 * account gets the email and role the admin chose, not what the form says.
 */
export async function acceptInvite(input: {
  token: string;
  name: string;
  password: string;
}): Promise<Result<{ email: string }>> {
  const invite = await db.query.invites.findFirst({ where: eq(invites.token, input.token) });
  if (!invite || inviteState(invite) !== 'pending') {
    return { ok: false, error: 'This invite has expired or was already used. Ask for a new one.' };
  }
  if (input.password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters.' };
  }
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Enter your name.' };

  const existing = await db.query.users.findFirst({ where: eq(users.email, invite.email) });
  if (existing) return { ok: false, error: 'This email already has an account. Sign in instead.' };

  // Claim the invite first, so two tabs can't both use it.
  const claimed = await db
    .update(invites)
    .set({ acceptedAt: new Date() })
    .where(and(eq(invites.id, invite.id), isNull(invites.acceptedAt), eq(invites.revoked, false)))
    .returning({ id: invites.id });
  if (!claimed.length) {
    return { ok: false, error: 'This invite was just used. Sign in instead.' };
  }

  await db.insert(users).values({
    name,
    email: invite.email,
    hashedPassword: await bcrypt.hash(input.password, 12),
    roleId: invite.roleId,
    status: 'active',
    emailVerified: new Date(),
  });
  return { ok: true, email: invite.email };
}
