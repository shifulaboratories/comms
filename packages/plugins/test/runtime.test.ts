import { describe, it, expect } from 'vitest';
import type { PluginManifest } from '@comms/plugin-sdk';
import { splitSettings } from '../src/store';
import { diffFingerprints, wants } from '../src/events';
import { validateWebhookInput } from '../src/webhooks';
import { remotePlugin } from '../src/remote-client';
import { createRemoteHandler, definePlugin } from '@comms/plugin-sdk';

const manifest: PluginManifest = {
  id: 'demo',
  name: 'Demo',
  version: '1.0.0',
  description: 'd',
  category: 'other',
  capabilities: ['lookup'],
  settings: [
    { key: 'domain', label: 'Domain', type: 'text', required: true },
    { key: 'token', label: 'Token', type: 'secret', required: true },
    { key: 'sync', label: 'Sync', type: 'boolean', default: true },
    {
      key: 'mode',
      label: 'Mode',
      type: 'select',
      default: 'a',
      options: [{ value: 'a', label: 'A' }],
    },
  ],
};

describe('splitSettings', () => {
  it('separates secrets from plain settings and applies defaults', () => {
    const r = splitSettings(manifest, { domain: ' acme ', token: 'xyz' });
    expect(r.errors).toEqual([]);
    expect(r.settings).toEqual({ domain: 'acme', sync: true, mode: 'a' });
    expect(r.secrets).toEqual({ token: 'xyz' });
  });

  it('keeps a stored secret when the field is left blank', () => {
    const r = splitSettings(manifest, { domain: 'acme', token: '', sync: false }, { token: 'old' });
    expect(r.errors).toEqual([]);
    expect(r.secrets).toEqual({ token: 'old' });
    expect(r.settings.sync).toBe(false);
  });

  it('reports missing required values and bad options', () => {
    const r = splitSettings(manifest, { mode: 'zzz' });
    expect(r.errors).toEqual([
      'Domain is required.',
      'Token is required.',
      'Mode has an unknown option.',
    ]);
  });
});

describe('event helpers', () => {
  it('diffs only meaningful conversation fields', () => {
    const base = { status: 'open', priority: 'normal', assignee: null, tags: ['a'] };
    expect(diffFingerprints(base, { ...base })).toEqual({});
    expect(diffFingerprints(base, { ...base, status: 'closed', tags: ['a', 'b'] })).toEqual({
      status: { from: 'open', to: 'closed' },
      tags: { from: ['a'], to: ['a', 'b'] },
    });
  });

  it('matches event filters', () => {
    expect(wants(['*'], 'message.sent')).toBe(true);
    expect(wants(['message.received'], 'message.sent')).toBe(false);
    expect(wants(undefined, 'message.sent')).toBe(false);
  });
});

describe('validateWebhookInput', () => {
  it('requires https and known events', () => {
    expect(validateWebhookInput({ url: 'ftp://x', events: ['*'] })).toMatch(/https/);
    expect(validateWebhookInput({ url: 'https://x.test/h', events: [] })).toMatch(/at least one/);
    expect(validateWebhookInput({ url: 'https://x.test/h', events: ['nope'] })).toMatch(
      /Unknown event/,
    );
    expect(
      validateWebhookInput({ url: 'https://x.test/h', events: ['message.received'] }),
    ).toBeNull();
    expect(validateWebhookInput({ url: 'http://localhost:3000/h', events: ['*'] })).toBeNull();
  });
});

describe('remote plugins end to end', () => {
  it('signs requests that the SDK handler accepts', async () => {
    const author = definePlugin({
      manifest: { ...manifest, settings: [], remote: { url: 'https://app.test/comms' } },
      lookup: async (ctx, s) => ({ cards: [{ title: `${s.name} via ${ctx.appUrl}` }] }),
    });
    const handler = createRemoteHandler(author, { secret: 'cps_secret' });
    const fetchToHandler = ((input: RequestInfo | URL, init?: RequestInit) =>
      handler(new Request(String(input), init))) as typeof fetch;
    const proxy = remotePlugin(author.manifest, 'cps_secret', {
      fetch: fetchToHandler,
      appUrl: 'https://comms.test',
    });
    const r = await proxy.lookup!(
      {
        settings: {},
        fetch,
        storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
        appUrl: null,
        log: { info() {}, warn() {}, error() {} },
      },
      { contactId: 'c', name: 'Ada', company: null, emails: [], phones: [] },
    );
    expect(r.cards[0]!.title).toBe('Ada via https://comms.test');

    const wrong = remotePlugin(author.manifest, 'not-the-secret', { fetch: fetchToHandler });
    await expect(
      wrong.lookup!(
        {
          settings: {},
          fetch,
          storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
          appUrl: null,
          log: { info() {}, warn() {}, error() {} },
        },
        { contactId: 'c', name: 'Ada', company: null, emails: [], phones: [] },
      ),
    ).rejects.toThrow(/401/);
  });
});
