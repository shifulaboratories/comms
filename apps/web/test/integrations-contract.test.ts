import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { COMMS_EVENT_TYPES } from '@comms/plugin-sdk';
import { matchRoute } from '../src/server/rest/routes';

/**
 * The Zapier, n8n and Make apps (integrations/) call the REST API by path.
 * Keep them honest: every request they make must hit a real route, and every
 * event they offer must be a real event, so renaming a route breaks CI here
 * rather than a customer's Zap.
 */
const root = join(__dirname, '../../../integrations');
const require = createRequire(import.meta.url);

function expectRoute(method: string, path: string, where: string) {
  const segments = path.split('?')[0]!.split('/').filter(Boolean);
  const m = matchRoute(method as 'GET', segments);
  expect(m && 'route' in m, `${where}: ${method} /api/v1${path}`).toBe(true);
}

describe('Zapier app', () => {
  const { TRIGGERS, LIST_TRIGGERS, EVENTS } = require(join(root, 'zapier/triggers.js'));
  const { CREATES } = require(join(root, 'zapier/creates.js'));
  const { SEARCHES } = require(join(root, 'zapier/searches.js'));

  it('offers every Comms event as an instant trigger', () => {
    expect(EVENTS.map((e: string[]) => e[1]).sort()).toEqual([...COMMS_EVENT_TYPES].sort());
  });

  it('only calls real routes', async () => {
    const seen: string[] = [];
    const z = {
      request: async (req: { url: string; method?: string }) => {
        expectRoute(req.method ?? 'GET', req.url, 'zapier');
        seen.push(`${req.method ?? 'GET'} ${req.url}`);
        return { data: { inboxes: [], teammates: [], tags: [], contacts: [], results: [] } };
      },
    };
    const bundle = {
      targetUrl: 'https://hooks.zapier.com/x',
      subscribeData: { id: 'whk_1' },
      cleanedRequest: {},
      inputData: {
        conversationId: 'cnv_1',
        contactId: 'ctc_1',
        body: 'x',
        address: '+15555550123',
        query: 'jamie',
        status: 'closed',
      },
    };
    for (const t of [...TRIGGERS, ...LIST_TRIGGERS]) {
      const op = t.operation;
      for (const fn of ['performSubscribe', 'performUnsubscribe', 'performList', 'perform'])
        if (op[fn]) await op[fn](z, bundle);
    }
    for (const a of [...CREATES, ...SEARCHES]) await a.operation.perform(z, bundle);
    expect(seen.length).toBeGreaterThan(20);
  });
});

describe('n8n node', () => {
  it('offers every Comms event in the trigger', async () => {
    const { COMMS_EVENTS } =
      await import('../../../integrations/n8n-nodes-comms/nodes/Comms/events');
    expect(COMMS_EVENTS.map((e) => e.value).sort()).toEqual([...COMMS_EVENT_TYPES].sort());
  });

  it('only calls real routes', () => {
    const dir = join(root, 'n8n-nodes-comms/nodes/Comms');
    const calls: [string, string][] = [];
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      const src = readFileSync(join(dir, f), 'utf8');
      for (const m of src.matchAll(
        /commsRequest\.call\(\s*this,\s*'([A-Z]+)',\s*[`']([^`']+)[`']/g,
      ))
        calls.push([m[1]!, m[2]!.replace(/\$\{[^}]+\}/g, 'x')]);
    }
    expect(calls.length).toBeGreaterThan(10);
    for (const [method, path] of calls) expectRoute(method, path, 'n8n');
  });
});

describe('Make app', () => {
  const app = JSON.parse(readFileSync(join(root, 'make/app/makecomapp.json'), 'utf8'));
  const read = (p: string) => JSON.parse(readFileSync(join(root, 'make/app', p), 'utf8'));

  it('every component file exists and parses', () => {
    const files = [
      app.generalCodeFiles.base,
      ...Object.values(app.components).flatMap((group) =>
        Object.values(group as Record<string, { codeFiles: Record<string, string> }>).flatMap((c) =>
          Object.values(c.codeFiles),
        ),
      ),
    ] as string[];
    for (const f of files) expect(() => read(f), f).not.toThrow();
  });

  it('offers every Comms event in the webhook', () => {
    const [events] = read('webhooks/events/events.params.iml.json');
    expect(events.options.map((o: { value: string }) => o.value).sort()).toEqual(
      [...COMMS_EVENT_TYPES].sort(),
    );
  });

  it('only calls real routes', () => {
    const strip = (u: string) =>
      u
        .replace('{{connection.baseUrl}}/api/v1', '')
        .replace('{{parameters.baseUrl}}/api/v1', '')
        .replace(/\{\{[^}]+\}\}/g, 'x');
    const comms: [string, string][] = [];
    for (const [id, m] of Object.entries(app.components.module) as [
      string,
      { codeFiles: { communication: string } },
    ][]) {
      const c = read(m.codeFiles.communication);
      if (c.url) comms.push([c.method ?? 'GET', strip(c.url)]);
      else expect(id).toBe('watchEvents');
    }
    for (const r of Object.values(app.components.rpc) as {
      codeFiles: { communication: string };
    }[]) {
      const c = read(r.codeFiles.communication);
      comms.push([c.method ?? 'GET', strip(c.url)]);
    }
    for (const f of ['attach', 'detach'] as const) {
      const c = read(app.components.webhook.events.codeFiles[f]);
      comms.push([c.method, strip(c.url)]);
    }
    comms.push(['GET', strip(read(app.components.connection.comms.codeFiles.communication).url)]);
    expect(comms.length).toBeGreaterThan(10);
    for (const [method, path] of comms) expectRoute(method, path, 'make');
  });
});
