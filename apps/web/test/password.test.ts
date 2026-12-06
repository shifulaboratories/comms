import { describe, it, expect, afterEach, vi } from 'vitest';
import bcryptjs from 'bcryptjs';

// Fresh module per test: the hasher choice is cached per process.
async function load(env?: string) {
  vi.resetModules();
  if (env) process.env.COMMS_PASSWORD_HASHER = env;
  else delete process.env.COMMS_PASSWORD_HASHER;
  return import('../src/server/password');
}

afterEach(() => {
  delete process.env.COMMS_PASSWORD_HASHER;
});

describe('password hashing', () => {
  it('uses the native (Rust) hasher when it loads', async () => {
    const { passwordHasher } = await load();
    expect((await passwordHasher()).name).toBe('native');
  });

  it('can be forced to bcryptjs', async () => {
    const { passwordHasher } = await load('js');
    expect((await passwordHasher()).name).toBe('js');
  });

  it('round-trips a password', async () => {
    const { hashPassword, verifyPassword } = await load();
    const hashed = await hashPassword('correct horse battery staple');
    expect(hashed).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPassword('correct horse battery staple', hashed)).toBe(true);
    expect(await verifyPassword('wrong', hashed)).toBe(false);
  });

  it('still accepts passwords saved by bcryptjs before the switch', async () => {
    const old = await bcryptjs.hash('pässwörd with ünicode', 4);
    const { verifyPassword } = await load();
    expect(await verifyPassword('pässwörd with ünicode', old)).toBe(true);
    expect(await verifyPassword('passwörd with ünicode', old)).toBe(false);
  });

  it('writes hashes the bcryptjs fallback can read', async () => {
    const native = await load();
    const hashed = await native.hashPassword('fallback-safe');
    const js = await load('js');
    expect(await js.verifyPassword('fallback-safe', hashed)).toBe(true);
  });

  it('treats a malformed hash as a wrong password', async () => {
    const { verifyPassword } = await load();
    expect(await verifyPassword('x', 'not-a-bcrypt-hash')).toBe(false);
    expect(await verifyPassword('x', '')).toBe(false);
  });
});
