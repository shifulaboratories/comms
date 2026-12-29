import { describe, it, expect } from 'vitest';
import { checkSignIn, type SignInDeps } from '../src/server/sign-in-policy';

const deps = (statuses: Record<string, string>, githubEmails: string[] = []): SignInDeps => ({
  userStatus: async (email) => statuses[email] ?? null,
  githubVerifiedEmails: async () => githubEmails,
});

describe('checkSignIn', () => {
  const team = { 'ana@acme.co': 'active', 'old@acme.co': 'disabled' };

  it('leaves passwords to the credentials provider', async () => {
    expect(
      await checkSignIn({ provider: 'credentials', type: 'credentials', email: 'x@y.z' }, deps({})),
    ).toEqual({ ok: true });
  });

  it('refuses a Google login with no Comms account (no self sign-up)', async () => {
    const v = await checkSignIn(
      {
        provider: 'google',
        type: 'oidc',
        email: 'stranger@gmail.com',
        profile: { email_verified: true },
      },
      deps(team),
    );
    expect(v).toEqual({ ok: false, reason: 'no_account' });
  });

  it('signs in an active teammate with a verified Google address, any case', async () => {
    const v = await checkSignIn(
      { provider: 'google', type: 'oidc', email: 'Ana@Acme.co', profile: { email_verified: true } },
      deps(team),
    );
    expect(v).toEqual({ ok: true });
  });

  it('refuses an unverified Google address', async () => {
    const v = await checkSignIn(
      {
        provider: 'google',
        type: 'oidc',
        email: 'ana@acme.co',
        profile: { email_verified: false },
      },
      deps(team),
    );
    expect(v).toEqual({ ok: false, reason: 'unverified' });
  });

  it('refuses a disabled teammate', async () => {
    const v = await checkSignIn(
      { provider: 'google', type: 'oidc', email: 'old@acme.co', profile: { email_verified: true } },
      deps(team),
    );
    expect(v).toEqual({ ok: false, reason: 'disabled' });
  });

  it('refuses a GitHub login whose address GitHub has not verified (takeover via linking)', async () => {
    const v = await checkSignIn(
      { provider: 'github', type: 'oauth', email: 'ana@acme.co', accessToken: 'gho_x' },
      deps(team, ['attacker@evil.co']),
    );
    expect(v).toEqual({ ok: false, reason: 'unverified' });
  });

  it('signs in via GitHub when the address is on the verified list', async () => {
    const v = await checkSignIn(
      { provider: 'github', type: 'oauth', email: 'ana@acme.co', accessToken: 'gho_x' },
      deps(team, ['ANA@acme.co']),
    );
    expect(v).toEqual({ ok: true });
  });

  it('refuses GitHub when the email list cannot be read', async () => {
    const v = await checkSignIn(
      { provider: 'github', type: 'oauth', email: 'ana@acme.co', accessToken: 'gho_x' },
      {
        userStatus: async () => 'active',
        githubVerifiedEmails: async () => {
          throw new Error('403');
        },
      },
    );
    expect(v).toEqual({ ok: false, reason: 'unverified' });
  });

  it('sends magic links only to existing teammates', async () => {
    expect(
      await checkSignIn(
        { provider: 'nodemailer', type: 'email', email: 'ana@acme.co' },
        deps(team),
      ),
    ).toEqual({ ok: true });
    expect(
      await checkSignIn(
        { provider: 'nodemailer', type: 'email', email: 'new@acme.co' },
        deps(team),
      ),
    ).toEqual({
      ok: false,
      reason: 'no_account',
    });
  });

  it('refuses providers it does not know how to verify', async () => {
    const v = await checkSignIn(
      {
        provider: 'someoidc',
        type: 'oidc',
        email: 'ana@acme.co',
        profile: { email_verified: true },
      },
      deps(team),
    );
    expect(v).toEqual({ ok: false, reason: 'unverified' });
  });
});
