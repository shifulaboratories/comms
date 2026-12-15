'use server';

import { hashPassword } from '@/server/password';
import { count } from '@comms/db';
import { users, OWNER_ROLE_ID } from '@comms/db';
import { db } from '@/server/db';
import { setSetting } from '@/server/settings';
import { rememberRequestOrigin } from '@/server/public-url';
import { validateSetup, type SetupErrors } from '@/lib/setup-validation';

export interface CreateAdminInput {
  name: string;
  email: string;
  password: string;
  orgName?: string;
}

export type ActionResult = { ok: true } | { ok: false; error: string; fields?: SetupErrors };

/**
 * First-run only: provision the initial owner account. Refuses to run once any
 * user already exists, so the setup wizard can't be replayed to escalate.
 */
export async function createFirstAdmin(input: CreateAdminInput): Promise<ActionResult> {
  const [row] = await db.select({ value: count() }).from(users);
  if (Number(row?.value ?? 0) > 0) {
    return { ok: false, error: 'This workspace is already set up. Sign in instead.' };
  }

  const fields = validateSetup(input);
  const first = Object.values(fields)[0];
  if (first) return { ok: false, error: first, fields };
  const email = input.email.trim().toLowerCase();

  const hashedPassword = await hashPassword(input.password);
  await db.insert(users).values({
    name: input.name.trim() || 'Admin',
    email,
    hashedPassword,
    roleId: OWNER_ROLE_ID,
    status: 'active',
    emailVerified: new Date(),
  });

  await setSetting('org', {
    orgName: input.orgName?.trim() || 'Comms',
    setupCompleted: true,
  });

  // Remember the address the admin opened Comms at, so the background worker
  // (which never sees a request) can point BlueBubbles at it without APP_URL.
  await rememberRequestOrigin();

  return { ok: true };
}
