import { describe, expect, it } from 'vitest';
import { validateSetup } from '../src/lib/setup-validation';
import { detectPlatform, explainSetupFailure } from '../src/lib/setup-problems';

describe('validateSetup', () => {
  const ok = { orgName: 'Acme', name: 'Jane', email: 'jane@acme.com', password: 'correct horse' };

  it('accepts a normal first admin', () => {
    expect(validateSetup(ok)).toEqual({});
  });

  it('puts each problem under its own field', () => {
    const errors = validateSetup({ orgName: '', name: ' ', email: 'jane', password: 'short' });
    expect(Object.keys(errors).sort()).toEqual(['email', 'name', 'password']);
    expect(errors.email).toContain('"jane"');
    expect(errors.password).toContain('3 more');
  });

  it('refuses the email as the password', () => {
    expect(validateSetup({ ...ok, password: 'jane@acme.com' }).password).toMatch(/email/);
  });

  it('caps the workspace name', () => {
    expect(validateSetup({ ...ok, orgName: 'x'.repeat(81) }).orgName).toBeTruthy();
  });
});

describe('detectPlatform', () => {
  it('reads the platform from the environment', () => {
    expect(detectPlatform({ RAILWAY_PROJECT_ID: 'p' })).toBe('railway');
    expect(detectPlatform({ COMMS_PLATFORM: 'cloudflare' })).toBe('cloudflare');
    expect(detectPlatform({ COMMS_LOCAL_BLUEBUBBLES_FILE: '/b.json' })).toBe('mac');
    expect(detectPlatform({ COMMS_DOCKER: '1' })).toBe('docker');
    expect(detectPlatform({})).toBe('other');
  });
});

describe('explainSetupFailure', () => {
  const pgError = (message: string, code?: string) =>
    Object.assign(new Error('Failed query: select count(*) from "users"'), {
      cause: Object.assign(new Error(message), code ? { code } : {}),
    });

  it('spots missing tables through the wrapped cause', () => {
    const p = explainSetupFailure(pgError('relation "users" does not exist', '42P01'), 'docker');
    expect(p.title).toBe('The database is empty');
    expect(p.fix.join(' ')).toContain('db:migrate');
  });

  it('tells Railway users to redeploy for missing tables', () => {
    const p = explainSetupFailure(pgError('relation "users" does not exist'), 'railway');
    expect(p.fix.join(' ')).toContain('Redeploy');
  });

  it('spots a wrong password', () => {
    const p = explainSetupFailure(
      pgError('password authentication failed for user "x"', '28P01'),
      'other',
    );
    expect(p.title).toMatch(/password/);
  });

  it('spots an unreachable database, with the Cloudflare fix', () => {
    const p = explainSetupFailure(
      pgError('connect ECONNREFUSED 10.0.0.1:5432', 'ECONNREFUSED'),
      'cloudflare',
    );
    expect(p.title).toBe("Comms can't reach its database");
    expect(p.fix.join(' ')).toContain('sslmode=require');
  });

  it('spots a missing database name', () => {
    const p = explainSetupFailure(pgError('database "comms" does not exist', '3D000'), 'other');
    expect(p.fix.join(' ')).toContain('createdb');
  });

  it('still says something useful for anything else', () => {
    const p = explainSetupFailure(new Error('boom'), 'mac');
    expect(p.detail).toBe('boom');
    expect(p.fix[0]).toContain('menu bar');
  });
});
