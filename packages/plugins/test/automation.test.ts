import { describe, it, expect } from 'vitest';
import {
  COMMS_EVENT_TYPES,
  createRemoteHandler,
  definePlugin,
  validateManifest,
  type ConversationPayload,
  type PluginManifest,
} from '@comms/plugin-sdk';
import { coerceActionInput, sanitizeActionResult } from '../src/actions';
import { eventsForChanges, exampleEvent } from '../src/events';
import { remotePlugin } from '../src/remote-client';

const conv: ConversationPayload = {
  id: 'cnv_1',
  number: 7,
  url: null,
  status: 'open',
  priority: 'normal',
  inboxId: 'inb_1',
  isGroup: false,
  title: null,
  assignee: { id: 'usr_2', name: 'Alex', email: 'a@x.test' },
  tags: ['billing', 'vip'],
  contact: null,
  createdAt: new Date(0).toISOString(),
  lastMessageAt: null,
};

describe('eventsForChanges', () => {
  it('adds assigned and tagged events next to updated', () => {
    const at = new Date();
    const events = eventsForChanges(
      conv,
      {
        assignee: { from: null, to: 'usr_2' },
        tags: { from: ['billing'], to: ['billing', 'vip'] },
      },
      at,
    );
    expect(events.map((e) => e.type)).toEqual([
      'conversation.updated',
      'conversation.assigned',
      'conversation.tagged',
    ]);
    expect(events[2]!.data.changes?.tags?.added).toEqual(['vip']);
    expect(events[1]!.data.changes).toEqual({ assignee: { from: null, to: 'usr_2' } });
  });

  it('does not fire tagged when a tag was only removed', () => {
    const events = eventsForChanges(
      conv,
      { tags: { from: ['billing', 'old'], to: ['billing'] } },
      new Date(),
    );
    expect(events.map((e) => e.type)).toEqual(['conversation.updated']);
  });

  it('fires closed on a status change to closed', () => {
    const events = eventsForChanges(
      { ...conv, status: 'closed' },
      { status: { from: 'open', to: 'closed' } },
      new Date(),
    );
    expect(events.map((e) => e.type)).toEqual(['conversation.updated', 'conversation.closed']);
  });
});

describe('exampleEvent', () => {
  it('has a sensible payload for every event type', () => {
    for (const type of COMMS_EVENT_TYPES) {
      const e = exampleEvent(type);
      expect(e.type).toBe(type);
      if (type.startsWith('contact.')) expect(e.data.contact?.name).toBeTruthy();
      else expect(e.data.conversation?.id).toBeTruthy();
      if (type.startsWith('message.') || type === 'note.created')
        expect(e.data.message?.text).toBeTruthy();
    }
    expect(exampleEvent('message.failed').data.message?.error).toBeTruthy();
  });
});

const actionManifest: PluginManifest = {
  id: 'pay-demo',
  name: 'Pay Demo',
  version: '1.0.0',
  description: 'd',
  category: 'payments',
  capabilities: ['actions'],
  settings: [],
  actions: [
    {
      id: 'payment-link',
      label: 'Send payment link',
      placement: 'composer',
      inputs: [
        { key: 'amount', label: 'Amount', type: 'number', required: true },
        {
          key: 'currency',
          label: 'Currency',
          type: 'select',
          default: 'usd',
          options: [
            { value: 'usd', label: 'USD' },
            { value: 'eur', label: 'EUR' },
          ],
        },
        { key: 'memo', label: 'Memo', type: 'text' },
      ],
    },
  ],
};

describe('action manifests', () => {
  it('validates actions', () => {
    expect(validateManifest(actionManifest)).toEqual([]);
    expect(
      validateManifest({
        ...actionManifest,
        actions: [
          { id: 'Bad Id', label: '', placement: 'sidebar' },
          {
            id: 'ok',
            label: 'Ok',
            placement: 'composer',
            inputs: [{ key: 's', label: 'S', type: 'secret' }],
          },
        ],
      }),
    ).toEqual([
      'actions[0].id must be lowercase letters, digits or dashes.',
      'actions[0].label is required.',
      'actions[0].placement must be one of: composer, conversation.',
      'actions[1].inputs[0] cannot be a secret.',
    ]);
  });

  it('definePlugin requires runAction for the actions capability', () => {
    expect(() => definePlugin({ manifest: actionManifest })).toThrow(/no runAction/);
  });

  it('coerces and checks inputs', () => {
    const action = actionManifest.actions![0]!;
    expect(coerceActionInput(action, {})).toEqual({ ok: false, error: 'Amount is required.' });
    expect(coerceActionInput(action, { amount: 'abc' })).toEqual({
      ok: false,
      error: 'Amount must be a number.',
    });
    expect(coerceActionInput(action, { amount: '12.5', currency: 'gbp' })).toEqual({
      ok: false,
      error: 'Currency: pick one of the options.',
    });
    expect(coerceActionInput(action, { amount: '12.5', memo: '  hi ' })).toEqual({
      ok: true,
      values: { amount: 12.5, currency: 'usd', memo: 'hi' },
    });
  });

  it('sanitizes results', () => {
    expect(
      sanitizeActionResult({
        insertText: '  pay here  ',
        note: '',
        toast: 'x'.repeat(500),
        cards: [],
        extra: 'dropped',
      }),
    ).toEqual({ insertText: 'pay here', toast: 'x'.repeat(200) });
    expect(sanitizeActionResult(null)).toEqual({});
  });
});

describe('remote actions end to end', () => {
  it('runs an action through the signed remote protocol', async () => {
    const plugin = definePlugin({
      manifest: { ...actionManifest, remote: { url: 'https://pay.example/comms' } },
      async runAction(_ctx, req) {
        return {
          insertText: `Pay ${req.input.amount} ${req.input.currency}: https://pay.example/l/1`,
          toast: `Made for ${req.subject.name}`,
        };
      },
    });
    const handler = createRemoteHandler(plugin, { secret: 's3cret' });
    const client = remotePlugin(plugin.manifest, 's3cret', {
      fetch: (input, init) => handler(new Request(String(input), init)),
    });
    const ctx = {
      settings: {},
      fetch,
      storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      log: { info() {}, warn() {}, error() {} },
      appUrl: null,
    };
    const res = await client.runAction!(ctx, {
      actionId: 'payment-link',
      subject: {
        contactId: 'c1',
        name: 'Jamie',
        company: null,
        emails: [],
        phones: ['+15555550123'],
      },
      conversationId: 'cnv_1',
      input: { amount: 20, currency: 'usd' },
      user: null,
    });
    expect(res).toEqual({
      insertText: 'Pay 20 usd: https://pay.example/l/1',
      toast: 'Made for Jamie',
    });

    const bad = remotePlugin(plugin.manifest, 'wrong', {
      fetch: (input, init) => handler(new Request(String(input), init)),
    });
    await expect(
      bad.runAction!(ctx, {
        actionId: 'payment-link',
        subject: { contactId: null, name: null, company: null, emails: [], phones: [] },
        conversationId: null,
        input: {},
        user: null,
      }),
    ).rejects.toThrow(/401/);
  });
});
