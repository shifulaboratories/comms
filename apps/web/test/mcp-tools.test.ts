import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The MCP tool catalog, with the server actions underneath mocked out: checks
 * the catalog is well-formed and documented, that access levels hide the
 * right tools, and that the tools translate a model's arguments into the
 * right server-action calls.
 */

const me = { id: 'u_me', name: 'Me', email: 'me@example.com', permissions: ['reports.view'] };

const h = vi.hoisted(() => {
  const fn = () => vi.fn();
  const table = () => ({ findFirst: vi.fn(), findMany: vi.fn(async (): Promise<unknown[]> => []) });
  return {
    db: {
      query: {
        conversations: table(),
        tags: table(),
        messages: table(),
        macros: table(),
        drafts: table(),
        contacts: table(),
        contactFacts: table(),
      },
    },
    session: {
      requireDbUser: fn(),
      can: (u: { permissions: string[] }, p: string) => u.permissions.includes(p),
      customerMessagingRefusal: vi.fn(() => null),
    },
    queries: {
      getConversation: fn(),
      listAgents: vi.fn(async () => [
        { id: 'u_dana', name: 'Dana', email: 'dana@example.com', role: null },
      ]),
      listConversations: fn(),
      listInboxes: fn(),
      listMacros: vi.fn(async () => [] as unknown[]),
      listTags: fn(),
      getMessages: fn(),
      getPersonProfile: fn(),
      inboxCounts: fn(),
    },
    inbox: {
      sendMessage: fn(),
      updateConversation: vi.fn(async () => ({ ok: true })),
      toggleTag: vi.fn(async () => ({ ok: true })),
      setFollowUp: fn(),
      markRead: vi.fn(async () => ({ ok: true })),
      markUnread: vi.fn(async () => ({ ok: true })),
      setMuted: vi.fn(async () => ({ ok: true })),
      cancelScheduled: vi.fn(async () => ({ ok: true })),
    },
    views: { createAndApplyTag: vi.fn(async () => ({ ok: true, tagId: 'tag_new' })) },
    pins: { setPinned: vi.fn(async () => ({ ok: true })) },
    imessage: { sendReaction: vi.fn(async () => ({ ok: true })) },
    drafts: {
      saveDraft: fn(),
      shareMyDraft: fn(),
      listMyDrafts: fn(),
      sendSharedDraft: vi.fn(async () => ({ ok: true, messageId: 'msg_sent' })),
    },
    features: vi.fn(async () => ({ reports: true })),
    buildReport: fn(),
  };
});

vi.mock('server-only', () => ({}));
vi.mock('@/server/db', () => ({ db: h.db }));
vi.mock('@/lib/session', () => h.session);
vi.mock('@/server/queries', () => h.queries);
vi.mock('@/server/actions/inbox', () => h.inbox);
vi.mock('@/server/actions/views', () => h.views);
vi.mock('@/server/actions/pins', () => h.pins);
vi.mock('@/server/actions/imessage', () => h.imessage);
vi.mock('@/server/actions/drafts', () => h.drafts);
vi.mock('@/server/actions/macros', () => ({ applyMacro: vi.fn() }));
vi.mock('@/server/actions/new-conversation', () => ({ startConversation: vi.fn() }));
vi.mock('@/server/actions/contacts', () => ({
  addContactFact: vi.fn(),
  nameContact: vi.fn(),
  updateContactDetails: vi.fn(),
}));
vi.mock('@/server/actions/scheduled', () => ({ listPending: vi.fn(async () => []) }));
vi.mock('@/server/search', () => ({ findSearchMatches: vi.fn(async () => []) }));
vi.mock('@/server/reports', () => ({ buildReport: h.buildReport }));
vi.mock('@/lib/parse-time', () => ({ parseNaturalTime: () => null }));
vi.mock('@comms/core', () => ({ publishEvent: vi.fn() }));
vi.mock('@comms/plugins', () => ({ lookupContact: vi.fn(), crmLinksForContact: vi.fn() }));
vi.mock('@comms/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@comms/db')>()),
  getOptionalFeatures: h.features,
}));

const { ALL_TOOLS } = await import('../src/server/mcp/app-tools');
const { handleMessage } = await import('../src/server/mcp/protocol');
const { ROUTES } = await import('../src/server/rest/routes');
const { toolAllowed } = await import('../src/lib/access');

const tool = (name: string) => {
  const t = ALL_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};

const conv = (over: Record<string, unknown> = {}) => ({
  id: 'conv_1',
  number: 7,
  inboxId: 'inb_1',
  status: 'open',
  priority: 'normal',
  tags: [] as { tag: { id: string; name: string } }[],
  contact: null,
  contactId: null,
  assignee: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.session.requireDbUser.mockResolvedValue(me);
  h.queries.getConversation.mockImplementation(async (id: string) =>
    id === 'conv_1' ? conv() : undefined,
  );
  h.db.query.conversations.findFirst.mockImplementation(async () => ({ id: 'conv_1' }));
  h.features.mockResolvedValue({ reports: true });
});

describe('the catalog', () => {
  it('has unique names and complete schemas', () => {
    const names = ALL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of ALL_TOOLS) {
      expect(t.name).toMatch(/^[a-z][a-z_]+$/);
      expect(t.description.length, t.name).toBeGreaterThan(20);
      expect(t.inputSchema.type, t.name).toBe('object');
      const props = (t.inputSchema.properties ?? {}) as Record<string, unknown>;
      for (const r of (t.inputSchema.required ?? []) as string[]) {
        expect(props, `${t.name} requires ${r}`).toHaveProperty(r);
      }
    }
  });

  it('says ticket numbers work wherever a conversationId is taken', () => {
    for (const t of ALL_TOOLS) {
      const p = (t.inputSchema.properties as Record<string, { description?: string }>)
        ?.conversationId;
      if (p) expect(p.description, t.name).toMatch(/#1042/);
    }
  });

  it('never marks a tool that reaches a customer as read-only', () => {
    for (const t of ALL_TOOLS.filter((x) => x.reachesCustomer)) {
      expect(t.annotations?.readOnlyHint, t.name).toBeFalsy();
    }
  });

  it('hides customer-facing tools below full access and all writes on read-only', () => {
    const visible = (access: 'full' | 'drafts' | 'read') =>
      ALL_TOOLS.filter((t) => toolAllowed(t, access)).map((t) => t.name);
    for (const name of [
      'send_reply',
      'start_conversation',
      'react_to_message',
      'send_shared_draft',
    ]) {
      expect(visible('full')).toContain(name);
      expect(visible('drafts')).not.toContain(name);
    }
    expect(visible('drafts')).toEqual(
      expect.arrayContaining([
        'draft_reply',
        'mark_conversation',
        'cancel_message',
        'tag_conversation',
      ]),
    );
    expect(visible('read').sort()).toEqual(
      expect.arrayContaining([
        'get_report',
        'find_contacts',
        'get_messages',
        'list_drafts',
        'list_scheduled',
      ]),
    );
    expect(visible('read')).not.toContain('mark_conversation');
    expect(visible('read')).not.toContain('cancel_message');
  });

  it('maps every REST route onto a real tool', () => {
    const names = new Set(ALL_TOOLS.map((t) => t.name));
    for (const r of ROUTES.filter((x) => x.tool)) expect(names, r.path).toContain(r.tool);
  });

  it('documents every tool in the README and the MCP guide', () => {
    for (const file of ['../../../README.md', '../../../docs/mcp.md']) {
      const doc = readFileSync(new URL(file, import.meta.url), 'utf8');
      for (const t of ALL_TOOLS) expect(doc, `${file}: ${t.name}`).toContain(`\`${t.name}\``);
    }
  });
});

describe('conversation references', () => {
  it('accepts a ticket number', async () => {
    const res = (await tool('update_conversation').handler({
      conversationId: '#7',
      status: 'closed',
    })) as { id: string };
    expect(h.db.query.conversations.findFirst).toHaveBeenCalled();
    expect(h.inbox.updateConversation).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv_1', status: 'closed' }),
    );
    expect(res.id).toBe('conv_1');
  });

  it('explains a miss in words the model can act on', async () => {
    h.db.query.conversations.findFirst.mockResolvedValueOnce(undefined);
    await expect(
      tool('update_conversation').handler({ conversationId: '#999', status: 'closed' }),
    ).rejects.toThrow(/No conversation "#999".*#1042/);
  });

  it('reports unknown tickets in a bulk update without stopping', async () => {
    h.db.query.conversations.findFirst.mockResolvedValueOnce(undefined);
    const res = await tool('bulk_update_conversations').handler({
      conversationIds: ['#404', 'conv_1'],
      status: 'closed',
    });
    expect(res).toEqual({ updated: 1, failed: [{ id: '#404', error: 'No such conversation.' }] });
  });
});

describe('tag_conversation', () => {
  it('refuses unknown tags unless asked to create them', async () => {
    await expect(
      tool('tag_conversation').handler({ conversationId: 'conv_1', add: ['VIP'] }),
    ).rejects.toThrow(/createMissing/);
    expect(h.views.createAndApplyTag).not.toHaveBeenCalled();
  });

  it('creates and applies a new tag once, without toggling it back off', async () => {
    h.queries.getConversation
      .mockResolvedValueOnce(conv())
      .mockResolvedValueOnce(conv({ tags: [{ tag: { id: 'tag_new', name: 'VIP' } }] }));
    const res = await tool('tag_conversation').handler({
      conversationId: 'conv_1',
      add: ['VIP'],
      createMissing: true,
    });
    expect(h.views.createAndApplyTag).toHaveBeenCalledWith({
      conversationId: 'conv_1',
      name: 'VIP',
    });
    expect(h.inbox.toggleTag).not.toHaveBeenCalled();
    expect(res).toMatchObject({ tags: ['VIP'], created: ['VIP'] });
  });

  it('matches existing tags case-insensitively', async () => {
    h.db.query.tags.findMany.mockResolvedValueOnce([{ id: 'tag_b', name: 'Billing' }]);
    await tool('tag_conversation').handler({ conversationId: 'conv_1', add: ['billing'] });
    expect(h.inbox.toggleTag).toHaveBeenCalledWith('conv_1', 'tag_b');
  });
});

describe('mark_conversation', () => {
  it('routes each flag to its action', async () => {
    await tool('mark_conversation').handler({
      conversationId: 'conv_1',
      read: false,
      muted: true,
      pinned: true,
    });
    expect(h.inbox.markUnread).toHaveBeenCalledWith('conv_1');
    expect(h.inbox.markRead).not.toHaveBeenCalled();
    expect(h.inbox.setMuted).toHaveBeenCalledWith('conv_1', true);
    expect(h.pins.setPinned).toHaveBeenCalledWith('conv_1', true);
  });

  it('needs something to change', async () => {
    await expect(tool('mark_conversation').handler({ conversationId: 'conv_1' })).rejects.toThrow(
      /Nothing to change/,
    );
  });
});

describe('react_to_message', () => {
  it('sends an emoji as the matching tapback, and removes with a dash', async () => {
    h.db.query.messages.findFirst.mockResolvedValue({ id: 'msg_1', isPrivateNote: false });
    await tool('react_to_message').handler({
      conversationId: 'conv_1',
      messageId: 'msg_1',
      reaction: '👍',
    });
    expect(h.imessage.sendReaction).toHaveBeenLastCalledWith({
      conversationId: 'conv_1',
      messageId: 'msg_1',
      reaction: 'like',
    });
    await tool('react_to_message').handler({
      conversationId: 'conv_1',
      messageId: 'msg_1',
      reaction: 'like',
      remove: true,
    });
    expect(h.imessage.sendReaction).toHaveBeenLastCalledWith(
      expect.objectContaining({ reaction: '-like' }),
    );
  });

  it('refuses notes, strangers and made-up tapbacks', async () => {
    const call = (reaction: string) =>
      tool('react_to_message').handler({ conversationId: 'conv_1', messageId: 'msg_1', reaction });
    await expect(call('🔥')).rejects.toThrow(/isn't a tapback/);
    h.db.query.messages.findFirst.mockResolvedValueOnce({ id: 'msg_1', isPrivateNote: true });
    await expect(call('love')).rejects.toThrow(/Internal notes/);
    h.db.query.messages.findFirst.mockResolvedValueOnce(undefined);
    await expect(call('love')).rejects.toThrow(/No message/);
    expect(h.imessage.sendReaction).not.toHaveBeenCalled();
  });
});

describe('get_report', () => {
  const report = {
    range: { from: 'a', to: 'b', days: 7, timeZone: 'UTC' },
    volume: { inbound: 1 },
    firstResponse: { asks: 1, answered: 1, medianSeconds: 60, p90Seconds: 60, averageSeconds: 60 },
    everyResponse: { asks: 1, answered: 1, medianSeconds: 60, p90Seconds: 60, averageSeconds: 60 },
    sla: { tracked: 0, breached: 0 },
    csat: { responses: 0, average: null },
    ai: { replies: 0, assisted: 0, untouched: 0, agent: 0, wordShare: 0, triaged: 0, byKind: {} },
    agents: [],
    daily: [],
  };

  it('returns the summarized report for the range asked', async () => {
    h.buildReport.mockResolvedValue(report);
    const res = (await tool('get_report').handler({ days: 7 })) as {
      firstResponse: { median: string };
    };
    expect(h.buildReport).toHaveBeenCalledWith({ days: 7, inboxId: null });
    expect(res.firstResponse.median).toBe('1m');
  });

  it('needs Reports on and the permission', async () => {
    h.features.mockResolvedValueOnce({ reports: false });
    await expect(tool('get_report').handler({})).rejects.toThrow(/switched off/);
    h.session.requireDbUser.mockResolvedValueOnce({ ...me, permissions: [] });
    await expect(tool('get_report').handler({})).rejects.toThrow(/reports\.view/);
    expect(h.buildReport).not.toHaveBeenCalled();
  });
});

describe('send_shared_draft', () => {
  it('resolves the author by name', async () => {
    const res = await tool('send_shared_draft').handler({
      conversationId: '#7',
      author: 'dana',
    });
    expect(h.drafts.sendSharedDraft).toHaveBeenCalledWith('conv_1', 'u_dana');
    expect(res).toMatchObject({ messageId: 'msg_sent' });
  });

  it('is refused on a drafts-only connection before anything runs', async () => {
    const res = await handleMessage(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'send_shared_draft', arguments: { conversationId: '#7', author: 'dana' } },
      },
      { name: 'comms', version: 't', tools: ALL_TOOLS, access: 'drafts' },
    );
    expect(res?.result).toMatchObject({ isError: true });
    expect(h.drafts.sendSharedDraft).not.toHaveBeenCalled();
  });
});

describe('list_macros', () => {
  it('filters by every word given', async () => {
    h.queries.listMacros.mockResolvedValueOnce([
      {
        id: 'm1',
        name: 'Refund issued',
        shortcut: 'refund',
        body: 'Your refund is on its way',
        actions: [],
      },
      { id: 'm2', name: 'Shipping delay', shortcut: null, body: 'Sorry for the wait', actions: [] },
    ]);
    const res = (await tool('list_macros').handler({ query: 'REFUND way' })) as {
      macros: { id: string }[];
    };
    expect(res.macros.map((m) => m.id)).toEqual(['m1']);
  });
});
