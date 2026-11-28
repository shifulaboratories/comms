import { describe, it, expect, vi } from 'vitest';
import {
  handleBody,
  handleMessage,
  LATEST_PROTOCOL_VERSION,
  RPC,
  ToolError,
  type ServerOptions,
} from '../src/server/mcp/protocol';

const opts = (over: Partial<ServerOptions> = {}): ServerOptions => ({
  name: 'comms',
  version: '0.0.0-test',
  instructions: 'be nice',
  tools: [
    {
      name: 'echo',
      description: 'echo args',
      inputSchema: { type: 'object' },
      annotations: { readOnlyHint: true },
      handler: async (args) => ({ got: args }),
    },
    {
      name: 'text',
      description: 'returns a string',
      inputSchema: { type: 'object' },
      handler: async () => 'plain',
    },
    {
      name: 'bad',
      description: 'fails politely',
      inputSchema: { type: 'object' },
      handler: async () => {
        throw new ToolError('No conversation with that id.');
      },
    },
    {
      name: 'boom',
      description: 'fails unexpectedly',
      inputSchema: { type: 'object' },
      handler: async () => {
        throw new Error('db down');
      },
    },
  ],
  ...over,
});

const req = (method: string, params?: Record<string, unknown>, id: number | string = 1) => ({
  jsonrpc: '2.0' as const,
  id,
  method,
  ...(params ? { params } : {}),
});

describe('initialize', () => {
  it('echoes a supported protocol version', async () => {
    const r = await handleMessage(req('initialize', { protocolVersion: '2025-03-26' }), opts());
    expect(r?.result).toMatchObject({
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'comms', version: '0.0.0-test' },
      instructions: 'be nice',
    });
  });

  it('falls back to the latest version for an unknown one', async () => {
    const r = await handleMessage(req('initialize', { protocolVersion: '1999-01-01' }), opts());
    expect((r?.result as { protocolVersion: string }).protocolVersion).toBe(
      LATEST_PROTOCOL_VERSION,
    );
  });
});

describe('tools', () => {
  it('lists tools without their handlers', async () => {
    const r = await handleMessage(req('tools/list'), opts());
    const tools = (r?.result as { tools: Record<string, unknown>[] }).tools;
    expect(tools.map((t) => t.name)).toEqual(['echo', 'text', 'bad', 'boom']);
    expect(tools[0]).toEqual({
      name: 'echo',
      description: 'echo args',
      inputSchema: { type: 'object' },
      annotations: { readOnlyHint: true },
    });
    expect(tools[0]).not.toHaveProperty('handler');
  });

  it('returns object results as text and structured content', async () => {
    const r = await handleMessage(req('tools/call', { name: 'echo', arguments: { a: 1 } }), opts());
    expect(r?.result).toEqual({
      content: [{ type: 'text', text: JSON.stringify({ got: { a: 1 } }, null, 2) }],
      structuredContent: { got: { a: 1 } },
    });
  });

  it('returns string results as-is', async () => {
    const r = await handleMessage(req('tools/call', { name: 'text' }), opts());
    expect(r?.result).toEqual({ content: [{ type: 'text', text: 'plain' }] });
  });

  it('reports a ToolError as an isError result the model can read', async () => {
    const onError = vi.fn();
    const r = await handleMessage(req('tools/call', { name: 'bad' }), opts({ onError }));
    expect(r?.error).toBeUndefined();
    expect(r?.result).toEqual({
      content: [{ type: 'text', text: 'No conversation with that id.' }],
      isError: true,
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it('logs unexpected failures but still answers', async () => {
    const onError = vi.fn();
    const r = await handleMessage(req('tools/call', { name: 'boom' }), opts({ onError }));
    expect((r?.result as { isError: boolean }).isError).toBe(true);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 'boom');
  });

  it('rejects unknown tools and non-object arguments as invalid params', async () => {
    const a = await handleMessage(req('tools/call', { name: 'nope' }), opts());
    expect(a?.error?.code).toBe(RPC.INVALID_PARAMS);
    const b = await handleMessage(req('tools/call', { name: 'echo', arguments: [1] }), opts());
    expect(b?.error?.code).toBe(RPC.INVALID_PARAMS);
  });
});

describe('framing', () => {
  it('answers ping and the empty resource/prompt lists', async () => {
    expect((await handleMessage(req('ping'), opts()))?.result).toEqual({});
    expect((await handleMessage(req('resources/list'), opts()))?.result).toEqual({ resources: [] });
    expect((await handleMessage(req('prompts/list'), opts()))?.result).toEqual({ prompts: [] });
  });

  it('returns null for notifications and stray responses', async () => {
    expect(
      await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, opts()),
    ).toBeNull();
    expect(await handleMessage({ jsonrpc: '2.0', id: 3, result: {} }, opts())).toBeNull();
  });

  it('flags unknown methods and malformed messages', async () => {
    expect((await handleMessage(req('nope/nope'), opts()))?.error?.code).toBe(RPC.METHOD_NOT_FOUND);
    expect((await handleMessage({ hello: 'world' }, opts()))?.error?.code).toBe(
      RPC.INVALID_REQUEST,
    );
  });

  it('handles batches in order and drops notification slots', async () => {
    const out = await handleBody(
      [
        req('ping', undefined, 'a'),
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        req('tools/list', undefined, 'b'),
      ],
      opts(),
    );
    expect(Array.isArray(out)).toBe(true);
    expect((out as { id: string }[]).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('rejects an empty batch and returns null for a batch of notifications', async () => {
    expect(((await handleBody([], opts())) as { error: { code: number } }).error.code).toBe(
      RPC.INVALID_REQUEST,
    );
    expect(
      await handleBody([{ jsonrpc: '2.0', method: 'notifications/initialized' }], opts()),
    ).toBeNull();
  });
});
