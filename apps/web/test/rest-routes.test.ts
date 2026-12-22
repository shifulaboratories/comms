import { describe, it, expect } from 'vitest';
import {
  coerceQuery,
  matchRoute,
  openApiDocument,
  statusForError,
  ROUTES,
} from '../src/server/rest/routes';

describe('matchRoute', () => {
  it('matches literal segments before params', () => {
    const m = matchRoute('GET', ['conversations', 'search']);
    expect(m && 'route' in m && m.route.tool).toBe('search_conversations');
  });

  it('extracts params', () => {
    const m = matchRoute('POST', ['conversations', 'conv_1', 'messages']);
    expect(m && 'route' in m && m).toMatchObject({
      route: { tool: 'send_reply' },
      params: { conversationId: 'conv_1' },
    });
  });

  it('reports allowed methods on a method mismatch', () => {
    expect(matchRoute('PUT', ['conversations'])).toEqual({ allowed: ['GET', 'POST'] });
  });

  it('returns null for unknown paths', () => {
    expect(matchRoute('GET', ['nope'])).toBeNull();
  });
});

describe('coerceQuery', () => {
  it('coerces by schema type', () => {
    const q = new URLSearchParams(
      'unreadOnly=true&limit=10&priority=high,urgent&assignee=me&snoozedUntil=null',
    );
    const out = coerceQuery(q, {
      properties: {
        unreadOnly: { type: 'boolean' },
        limit: { type: 'integer' },
        priority: { type: 'array' },
        assignee: { type: 'string' },
        snoozedUntil: { type: ['string', 'null'] },
      },
    });
    expect(out).toEqual({
      unreadOnly: true,
      limit: 10,
      priority: ['high', 'urgent'],
      assignee: 'me',
      snoozedUntil: null,
    });
  });
});

describe('statusForError', () => {
  it('maps tool errors to HTTP statuses', () => {
    expect(statusForError('No conversation with id "x".')).toBe(404);
    expect(statusForError('Forbidden: the "system.admin" permission is required')).toBe(403);
    expect(statusForError('Invalid arguments: body: Required')).toBe(400);
  });
});

describe('openApiDocument', () => {
  it('documents every route with path params and bodies', () => {
    const doc = openApiDocument('https://comms.test/', '1.0.0', {
      send_reply: {
        description: 'Send',
        inputSchema: {
          type: 'object',
          properties: { conversationId: { type: 'string' }, body: { type: 'string' } },
          required: ['conversationId', 'body'],
        },
      },
    });
    expect(doc.servers[0]!.url).toBe('https://comms.test/api/v1');
    const post = (doc.paths['/conversations/{conversationId}/messages'] as Record<string, any>)
      .post;
    expect(post.parameters).toEqual([
      { name: 'conversationId', in: 'path', required: true, schema: { type: 'string' } },
    ]);
    expect(post.requestBody.content['application/json'].schema).toEqual({
      type: 'object',
      properties: { body: { type: 'string' } },
      required: ['body'],
    });
    const count = Object.values(doc.paths).reduce((n, p) => n + Object.keys(p).length, 0);
    expect(count).toBe(ROUTES.length);
  });
});

describe('REST hooks routes', () => {
  it('matches subscribe, sample and unsubscribe', async () => {
    const { matchRoute } = await import('../src/server/rest/routes');
    const sub = matchRoute('POST', ['hooks']);
    expect(sub && 'route' in sub && sub.route.hook).toBe('subscribe');
    const sample = matchRoute('GET', ['hooks', 'sample']);
    expect(sample && 'route' in sample && sample.route.hook).toBe('sample');
    const del = matchRoute('DELETE', ['hooks', 'whk_1']);
    expect(del && 'route' in del && del.route.hook).toBe('unsubscribe');
    expect(del && 'route' in del && del.params.hookId).toBe('whk_1');
  });
});
