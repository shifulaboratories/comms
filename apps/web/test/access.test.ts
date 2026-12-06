import { describe, it, expect } from 'vitest';
import {
  accessFromScope,
  isAccess,
  refusalFor,
  requestedAccess,
  toolAllowed,
} from '../src/lib/access';
import { grantedScope } from '../src/lib/oauth';
import { handleMessage, type ServerOptions } from '../src/server/mcp/protocol';

describe('access levels', () => {
  it('reads the level from a granted scope, treating legacy grants as full', () => {
    expect(accessFromScope('comms offline_access')).toBe('full');
    expect(accessFromScope(null)).toBe('full');
    expect(accessFromScope('comms:drafts offline_access')).toBe('drafts');
    expect(accessFromScope('comms:read')).toBe('read');
  });

  it('round-trips through grantedScope and keeps offline_access', () => {
    expect(grantedScope('comms offline_access', 'drafts')).toBe('comms:drafts offline_access');
    expect(grantedScope('comms:read', 'full')).toBe('comms');
    expect(accessFromScope(grantedScope('offline_access', 'read'))).toBe('read');
  });

  it('notices when a client asks for less', () => {
    expect(requestedAccess('comms offline_access')).toBeNull();
    expect(requestedAccess('comms:read offline_access')).toBe('read');
    expect(requestedAccess('comms:drafts')).toBe('drafts');
  });

  it('decides which tools each level gets', () => {
    const read = { annotations: { readOnlyHint: true } };
    const write = { annotations: {} };
    const send = { reachesCustomer: true };
    expect([read, write, send].map((t) => toolAllowed(t, 'full'))).toEqual([true, true, true]);
    expect([read, write, send].map((t) => toolAllowed(t, 'drafts'))).toEqual([true, true, false]);
    expect([read, write, send].map((t) => toolAllowed(t, 'read'))).toEqual([true, false, false]);
  });

  it('validates levels and explains refusals', () => {
    expect(isAccess('drafts')).toBe(true);
    expect(isAccess('admin')).toBe(false);
    expect(refusalFor('read')).toMatch(/^This connection is read-only/);
    expect(refusalFor('drafts')).toMatch(/^This connection can write drafts/);
  });
});

describe('MCP server under an access level', () => {
  const opts = (access: ServerOptions['access']): ServerOptions => ({
    name: 'comms',
    version: 't',
    access,
    tools: [
      {
        name: 'look',
        description: '',
        inputSchema: { type: 'object' },
        annotations: { readOnlyHint: true },
        handler: async () => 'ok',
      },
      { name: 'tag', description: '', inputSchema: { type: 'object' }, handler: async () => 'ok' },
      {
        name: 'send',
        description: '',
        inputSchema: { type: 'object' },
        reachesCustomer: true,
        handler: async () => 'sent',
      },
    ],
    prompts: [
      { name: 'brief', description: 'b', render: () => 'brief me' },
      {
        name: 'triage',
        description: 't',
        needs: 'drafts',
        arguments: [{ name: 'who', required: true }],
        render: ({ who }) => `triage for ${who}`,
      },
    ],
  });
  const names = async (access: ServerOptions['access'], method: string, key: string) => {
    const r = await handleMessage({ jsonrpc: '2.0', id: 1, method }, opts(access));
    return ((r?.result as Record<string, { name: string }[]>)[key] ?? []).map((t) => t.name);
  };

  it('lists only the tools the level allows', async () => {
    expect(await names('full', 'tools/list', 'tools')).toEqual(['look', 'tag', 'send']);
    expect(await names('drafts', 'tools/list', 'tools')).toEqual(['look', 'tag']);
    expect(await names('read', 'tools/list', 'tools')).toEqual(['look']);
  });

  it('refuses a hidden tool as a readable result, without running it', async () => {
    const r = await handleMessage(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send', arguments: {} } },
      opts('drafts'),
    );
    expect(r?.result).toMatchObject({ isError: true });
    expect(JSON.stringify(r?.result)).toMatch(/draft_reply/);
  });

  it('offers prompts by level and renders them with arguments', async () => {
    expect(await names('read', 'prompts/list', 'prompts')).toEqual(['brief']);
    expect(await names('full', 'prompts/list', 'prompts')).toEqual(['brief', 'triage']);
    const missing = await handleMessage(
      { jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'triage' } },
      opts('full'),
    );
    expect(missing?.error?.message).toMatch(/who/);
    const ok = await handleMessage(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'prompts/get',
        params: { name: 'triage', arguments: { who: 'me' } },
      },
      opts('full'),
    );
    expect(ok?.result).toMatchObject({
      messages: [{ role: 'user', content: { type: 'text', text: 'triage for me' } }],
    });
  });

  it('advertises prompts in initialize only when there are some', async () => {
    const r = await handleMessage(
      { jsonrpc: '2.0', id: 5, method: 'initialize', params: {} },
      opts('full'),
    );
    expect(r?.result).toMatchObject({ capabilities: { prompts: { listChanged: false } } });
  });
});
