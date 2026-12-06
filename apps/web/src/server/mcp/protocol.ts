import { refusalFor, toolAllowed, type Access } from '../../lib/access';

/**
 * A minimal, dependency-free MCP server core (JSON-RPC 2.0 over the
 * Streamable HTTP transport, stateless mode).
 *
 * Comms only exposes tools, and every request is independently authenticated
 * by its bearer token, so there is no session to keep: each POST carries one
 * JSON-RPC message (or a batch) and gets its answer back as plain JSON. That
 * is a fully conforming subset of the spec, it runs unchanged on Railway,
 * Cloudflare Containers or a Mac Mini, and it keeps the protocol logic pure
 * enough to unit-test without a server.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export const RPC = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export interface ToolContent {
  type: 'text';
  text: string;
}

export interface ToolResult {
  content: ToolContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
  /**
   * Sends something a customer sees. Hidden from, and refused for,
   * connections limited to drafts or reads.
   */
  reachesCustomer?: boolean;
  /** Return a value (serialised as JSON for the model) or throw a ToolError. */
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

/** A failure the model should see and can recover from (bad id, no permission…). */
export class ToolError extends Error {}

export interface PromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

/**
 * A ready-made instruction the user can pick in their AI app (Claude shows
 * these in the "+" menu). Pure text: the model then uses the tools.
 */
export interface PromptDefinition {
  name: string;
  title?: string;
  description: string;
  arguments?: PromptArgument[];
  /** Prompts that only make sense with this access or more are hidden below it. */
  needs?: Access;
  render: (args: Record<string, string>) => string;
}

export interface ServerOptions {
  name: string;
  version: string;
  instructions?: string;
  tools: ToolDefinition[];
  prompts?: PromptDefinition[];
  /** What this connection may do. Default full. */
  access?: Access;
  /** Called with unexpected (non-ToolError) failures, for logging. */
  onError?: (err: unknown, tool: string) => void;
}

function reply(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function fail(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

export function toolResult(value: unknown): ToolResult {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const out: ToolResult = { content: [{ type: 'text', text }] };
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    out.structuredContent = value as Record<string, unknown>;
  }
  return out;
}

function isRequest(msg: unknown): msg is JsonRpcRequest {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { jsonrpc?: unknown }).jsonrpc === '2.0' &&
    typeof (msg as { method?: unknown }).method === 'string'
  );
}

/**
 * Handle one JSON-RPC message. Returns `null` for notifications (and for
 * stray responses), which the transport answers with 202 Accepted.
 */
export async function handleMessage(
  msg: unknown,
  opts: ServerOptions,
): Promise<JsonRpcResponse | null> {
  if (!isRequest(msg)) {
    // A client→server response (to a request we never send) or junk.
    if (typeof msg === 'object' && msg !== null && 'id' in msg && !('method' in msg)) return null;
    return fail(null, RPC.INVALID_REQUEST, 'Invalid JSON-RPC request.');
  }
  const isNotification = msg.id === undefined;
  if (isNotification) return null;
  const id = msg.id ?? null;
  const params = msg.params ?? {};
  const access = opts.access ?? 'full';
  const tools = opts.tools.filter((t) => toolAllowed(t, access));
  const prompts = (opts.prompts ?? []).filter((p) => !p.needs || atLeast(access, p.needs));

  switch (msg.method) {
    case 'initialize': {
      const requested = String(params.protocolVersion ?? '');
      const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
        ? requested
        : LATEST_PROTOCOL_VERSION;
      return reply(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          ...(opts.prompts?.length ? { prompts: { listChanged: false } } : {}),
        },
        serverInfo: { name: opts.name, version: opts.version },
        ...(opts.instructions ? { instructions: opts.instructions } : {}),
      });
    }
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      return reply(id, {
        tools: tools.map((t) => ({
          name: t.name,
          ...(t.title ? { title: t.title } : {}),
          description: t.description,
          inputSchema: t.inputSchema,
          ...(t.annotations ? { annotations: t.annotations } : {}),
        })),
      });
    case 'tools/call': {
      const name = params.name;
      const tool = opts.tools.find((t) => t.name === name);
      if (!tool) return fail(id, RPC.INVALID_PARAMS, `Unknown tool: ${String(name)}`);
      if (!toolAllowed(tool, access)) {
        // A result, not a protocol error, so the model reads why and adapts.
        return reply(id, { content: [{ type: 'text', text: refusalFor(access) }], isError: true });
      }
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      if (typeof args !== 'object' || Array.isArray(args)) {
        return fail(id, RPC.INVALID_PARAMS, 'Tool arguments must be an object.');
      }
      try {
        return reply(id, toolResult(await tool.handler(args)));
      } catch (err) {
        // Tool failures are results, not protocol errors: the model reads them
        // and can correct itself ("no conversation with that id").
        if (!(err instanceof ToolError)) opts.onError?.(err, tool.name);
        const message = err instanceof Error ? err.message : 'Tool failed.';
        return reply(id, { content: [{ type: 'text', text: message }], isError: true });
      }
    }
    // Comms has no resources; answer the list calls empty so clients that
    // probe them unconditionally don't log errors.
    case 'resources/list':
      return reply(id, { resources: [] });
    case 'resources/templates/list':
      return reply(id, { resourceTemplates: [] });
    case 'prompts/list':
      return reply(id, {
        prompts: prompts.map((p) => ({
          name: p.name,
          ...(p.title ? { title: p.title } : {}),
          description: p.description,
          ...(p.arguments?.length ? { arguments: p.arguments } : {}),
        })),
      });
    case 'prompts/get': {
      const prompt = prompts.find((p) => p.name === params.name);
      if (!prompt) return fail(id, RPC.INVALID_PARAMS, `Unknown prompt: ${String(params.name)}`);
      const raw = (params.arguments ?? {}) as Record<string, unknown>;
      const args: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) if (v != null) args[k] = String(v);
      const missing = (prompt.arguments ?? []).filter((a) => a.required && !args[a.name]?.trim());
      if (missing.length) {
        return fail(
          id,
          RPC.INVALID_PARAMS,
          `Missing argument(s): ${missing.map((a) => a.name).join(', ')}`,
        );
      }
      return reply(id, {
        description: prompt.description,
        messages: [{ role: 'user', content: { type: 'text', text: prompt.render(args) } }],
      });
    }
    default:
      return fail(id, RPC.METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
  }
}

/** Handle a request body that is one message or a JSON-RPC batch. */
export async function handleBody(
  body: unknown,
  opts: ServerOptions,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(body)) {
    if (body.length === 0) return fail(null, RPC.INVALID_REQUEST, 'Empty batch.');
    const out: JsonRpcResponse[] = [];
    // Sequential on purpose: a batch like "assign, then reply" must keep its order.
    for (const m of body) {
      const r = await handleMessage(m, opts);
      if (r) out.push(r);
    }
    return out.length ? out : null;
  }
  return handleMessage(body, opts);
}

const RANK: Record<Access, number> = { read: 0, drafts: 1, full: 2 };
function atLeast(have: Access, need: Access): boolean {
  return RANK[have] >= RANK[need];
}
