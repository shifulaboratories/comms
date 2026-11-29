import { describe, it, expect } from 'vitest';
import {
  createRemoteHandler,
  definePlugin,
  lookupSummary,
  signPayload,
  validateManifest,
  verifySignature,
  type PluginManifest,
} from '../src/index';

const manifest: PluginManifest = {
  id: 'acme-orders',
  name: 'Acme Orders',
  version: '1.0.0',
  description: 'Orders from Acme.',
  category: 'commerce',
  capabilities: ['lookup'],
  settings: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
};

describe('validateManifest', () => {
  it('accepts a good manifest', () => {
    expect(validateManifest(manifest)).toEqual([]);
  });

  it('reports every problem at once', () => {
    const errors = validateManifest({
      ...manifest,
      id: 'Bad Id',
      capabilities: ['teleport'],
      settings: [{ key: 'a', label: '', type: 'nope' }],
    });
    expect(errors.length).toBeGreaterThanOrEqual(4);
    expect(errors.join(' ')).toMatch(/id must be/);
    expect(errors.join(' ')).toMatch(/Unknown capability/);
  });

  it('requires https for remote plugins (localhost excepted)', () => {
    expect(validateManifest({ ...manifest, remote: { url: 'http://example.com' } })).toContain(
      'remote.url must use https.',
    );
    expect(validateManifest({ ...manifest, remote: { url: 'http://localhost:8787' } })).toEqual([]);
  });

  it('rejects unknown events', () => {
    expect(validateManifest({ ...manifest, events: ['message.exploded'] }).join()).toMatch(
      /Unknown event/,
    );
  });
});

describe('definePlugin', () => {
  it('throws when a declared hook is missing', () => {
    expect(() => definePlugin({ manifest })).toThrow(/no lookup\(\)/);
  });
  it('returns the plugin when valid', () => {
    const p = definePlugin({ manifest, lookup: async () => ({ cards: [] }) });
    expect(p.manifest.id).toBe('acme-orders');
  });
});

describe('signatures', () => {
  it('round-trips', async () => {
    const header = await signPayload('s3cret', '{"a":1}');
    expect(await verifySignature('s3cret', '{"a":1}', header)).toBe(true);
  });
  it('rejects a tampered body, wrong secret, or stale timestamp', async () => {
    const header = await signPayload('s3cret', '{"a":1}');
    expect(await verifySignature('s3cret', '{"a":2}', header)).toBe(false);
    expect(await verifySignature('other', '{"a":1}', header)).toBe(false);
    const old = await signPayload('s3cret', 'x', 1_000);
    expect(await verifySignature('s3cret', 'x', old)).toBe(false);
    expect(await verifySignature('s3cret', 'x', old, { now: 1_100 })).toBe(true);
    expect(await verifySignature('s3cret', 'x', null)).toBe(false);
  });
});

describe('createRemoteHandler', () => {
  const plugin = definePlugin({
    manifest,
    lookup: async (ctx, subject) => ({
      cards: [
        {
          title: `Hi ${subject.name}`,
          fields: [{ label: 'key', value: String(ctx.settings.apiKey) }],
        },
      ],
    }),
  });
  const handler = createRemoteHandler(plugin, { secret: 'shh' });

  it('serves the manifest on GET', async () => {
    const res = await handler(new Request('https://x.test/', { method: 'GET' }));
    expect(await res.json()).toMatchObject({ id: 'acme-orders' });
  });

  it('rejects unsigned requests', async () => {
    const res = await handler(new Request('https://x.test/', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(401);
  });

  it('dispatches a signed lookup', async () => {
    const body = JSON.stringify({
      type: 'lookup',
      settings: { apiKey: 'k1' },
      subject: { contactId: 'c', name: 'Ada', company: null, emails: [], phones: ['+15551234567'] },
    });
    const res = await handler(
      new Request('https://x.test/', {
        method: 'POST',
        body,
        headers: { 'comms-signature': await signPayload('shh', body) },
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { cards: { title: string; fields: { value: string }[] }[] };
    expect(json.cards[0]!.title).toBe('Hi Ada');
    expect(json.cards[0]!.fields[0]!.value).toBe('k1');
  });
});

describe('lookupSummary', () => {
  it('prefers the plugin summary and falls back to the cards', () => {
    expect(lookupSummary({ cards: [], summary: 'VIP' })).toBe('VIP');
    expect(
      lookupSummary({
        cards: [
          {
            title: 'Ada',
            badge: { label: 'Active' },
            fields: [{ label: 'Orders', value: '3' }],
            itemsTitle: 'Recent',
            items: [{ title: '#1', meta: '$5' }],
          },
        ],
      }),
    ).toBe('Ada · Active · Orders: 3 · Recent: #1 $5');
  });
});
