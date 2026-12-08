import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Old clients keep working after a server update: Zapier zaps, scripts on the
 * REST API, and Claude or ChatGPT connected over MCP all have names and
 * arguments baked in. This test holds the server to what it has published in
 * `api-contract.json`:
 *
 * - no REST route or MCP tool disappears,
 * - no argument a tool accepted disappears,
 * - no existing tool gains a required argument (old callers don't send it).
 *
 * Adding routes, tools and optional arguments is always fine. Record them
 * with `UPDATE_API_CONTRACT=1 pnpm vitest run apps/web/test/api-contract.test.ts`
 * so the next release is held to them too.
 */

// Only the tool and route definitions are read, never run: stub what they
// would reach at call time.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/session', () => ({}));
vi.mock('@/auth', () => ({}));

const contractPath = join(dirname(fileURLToPath(import.meta.url)), 'api-contract.json');

interface Contract {
  rest: string[];
  mcp: Record<string, { params: string[]; required: string[] }>;
}

async function current(): Promise<Contract> {
  const { ROUTES } = await import('../src/server/rest/routes');
  const { ALL_TOOLS } = await import('../src/server/mcp/app-tools');
  const mcp: Contract['mcp'] = {};
  for (const t of ALL_TOOLS) {
    const schema = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    mcp[t.name] = {
      params: Object.keys(schema.properties ?? {}).sort(),
      required: [...(schema.required ?? [])].sort(),
    };
  }
  return {
    rest: ROUTES.map((r) => `${r.method} ${r.path}`).sort(),
    mcp: Object.fromEntries(Object.entries(mcp).sort(([a], [b]) => a.localeCompare(b))),
  };
}

describe('REST and MCP stay backward compatible', async () => {
  const now = await current();
  if (process.env.UPDATE_API_CONTRACT || !existsSync(contractPath)) {
    writeFileSync(contractPath, JSON.stringify(now, null, 2) + '\n');
  }
  const published = JSON.parse(readFileSync(contractPath, 'utf8')) as Contract;

  it('keeps every REST route', () => {
    const missing = published.rest.filter((r) => !now.rest.includes(r));
    expect(missing, 'REST routes removed or renamed; old integrations call these').toEqual([]);
  });

  it('keeps every MCP tool and its arguments', () => {
    const problems: string[] = [];
    for (const [name, was] of Object.entries(published.mcp)) {
      const is = now.mcp[name];
      if (!is) {
        problems.push(`${name}: tool removed`);
        continue;
      }
      for (const p of was.params)
        if (!is.params.includes(p)) problems.push(`${name}: argument "${p}" removed`);
      for (const r of is.required)
        if (!was.required.includes(r)) problems.push(`${name}: "${r}" is newly required`);
    }
    expect(problems, 'connected AI assistants call these tools with these arguments').toEqual([]);
  });
});
