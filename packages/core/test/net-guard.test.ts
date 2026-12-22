import { describe, it, expect } from 'vitest';
import { assertPublicUrl, isPrivateAddress } from '../src/net-guard';

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.10',
    '169.254.169.254',
    '100.100.1.1',
    '0.0.0.0',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    'not-an-ip',
  ])('refuses %s', (ip) => expect(isPrivateAddress(ip)).toBe(true));

  it.each(['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s',
    (ip) => expect(isPrivateAddress(ip)).toBe(false),
  );
});

describe('assertPublicUrl', () => {
  const resolveTo = (addrs: string[]) => async () => addrs;

  it('accepts a public https URL', async () => {
    const u = await assertPublicUrl('https://claude.ai/oauth/meta.json', {
      resolve: resolveTo(['160.79.104.10']),
    });
    expect(u.hostname).toBe('claude.ai');
  });

  it('refuses http unless allowed', async () => {
    await expect(
      assertPublicUrl('http://example.com/x', { resolve: resolveTo(['93.184.216.34']) }),
    ).rejects.toThrow();
    await expect(
      assertPublicUrl('http://example.com/x', {
        allowHttp: true,
        resolve: resolveTo(['93.184.216.34']),
      }),
    ).resolves.toBeInstanceOf(URL);
  });

  it('refuses hosts that resolve to private addresses, even one of several', async () => {
    await expect(
      assertPublicUrl('https://evil.example/x', { resolve: resolveTo(['10.0.0.5']) }),
    ).rejects.toThrow();
    await expect(
      assertPublicUrl('https://evil.example/x', { resolve: resolveTo(['8.8.8.8', '127.0.0.1']) }),
    ).rejects.toThrow();
  });

  it('refuses IP literals, localhost names and credentials', async () => {
    for (const u of [
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/x',
      'https://redis.internal/x',
      'https://user:pw@example.com/x',
      'file:///etc/passwd',
      'not a url',
    ]) {
      await expect(assertPublicUrl(u, { resolve: resolveTo(['8.8.8.8']) }), u).rejects.toThrow();
    }
  });

  it('refuses a host that does not resolve', async () => {
    await expect(
      assertPublicUrl('https://nope.example/x', {
        resolve: async () => {
          throw new Error('ENOTFOUND');
        },
      }),
    ).rejects.toThrow();
  });
});
