/**
 * Password hashing for sign-in, sign-up, invites and password changes.
 *
 * Uses @node-rs/bcrypt (Rust, through napi-rs), which runs off the main
 * thread. The pure-JavaScript bcryptjs it replaces kept the event loop busy:
 * measured on a 4-core machine at cost 12, a burst of sign-ins froze the
 * whole server (every page, API call and live update) for up to 808 ms,
 * against 10 to 16 ms with the native version, and eight checks at once took
 * 2.7 s instead of 0.6 s.
 *
 * Hashes are plain bcrypt either way, so nothing is migrated: passwords saved
 * by bcryptjs ($2a$) verify with the native code, and new native hashes ($2b$)
 * verify with bcryptjs. That is what makes the fallback safe: if the native
 * binary can't load (a platform with no prebuilt build, or a copy installed
 * for a different CPU), Comms logs it once and keeps working with bcryptjs.
 * COMMS_PASSWORD_HASHER=js forces the fallback.
 */
import bcryptjs from 'bcryptjs';

/** bcrypt work factor for new hashes. Same as before the switch. */
export const PASSWORD_COST = 12;

export type PasswordHasher = {
  name: 'native' | 'js';
  hash(password: string, cost: number): Promise<string>;
  verify(password: string, hashed: string): Promise<boolean>;
};

export const jsHasher: PasswordHasher = {
  name: 'js',
  hash: (password, cost) => bcryptjs.hash(password, cost),
  verify: (password, hashed) => bcryptjs.compare(password, hashed),
};

let chosen: Promise<PasswordHasher> | undefined;

async function loadHasher(): Promise<PasswordHasher> {
  if (process.env.COMMS_PASSWORD_HASHER === 'js') return jsHasher;
  try {
    const native = await import('@node-rs/bcrypt');
    // Prove the binary works before trusting it with real sign-ins.
    const probe = await native.hash('probe', { cost: 4 });
    if (!(await native.verify('probe', probe))) throw new Error('self-check failed');
    return {
      name: 'native',
      hash: (password, cost) => native.hash(password, { cost }),
      verify: (password, hashed) => native.verify(password, hashed),
    };
  } catch (err) {
    console.warn(
      '[comms] native password hashing unavailable, using bcryptjs (slower, blocks the server during sign-ins):',
      err instanceof Error ? err.message : err,
    );
    return jsHasher;
  }
}

/** The hasher in use, loaded once per process. */
export function passwordHasher(): Promise<PasswordHasher> {
  chosen ??= loadHasher();
  return chosen;
}

export async function hashPassword(password: string): Promise<string> {
  return (await passwordHasher()).hash(password, PASSWORD_COST);
}

/** False for a wrong password and for anything that isn't a bcrypt hash. */
export async function verifyPassword(password: string, hashed: string): Promise<boolean> {
  try {
    return await (await passwordHasher()).verify(password, hashed);
  } catch {
    return false;
  }
}
