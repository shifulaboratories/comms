'use strict';

/**
 * Instant triggers, one per Comms event. Each subscribes through
 * POST /api/v1/hooks when the Zap turns on, unsubscribes when it turns off,
 * and loads real recent examples from /api/v1/hooks/sample.
 */

const EVENTS = [
  ['message_received', 'message.received', 'New Message Received', 'Triggers when a customer texts you.'],
  ['message_sent', 'message.sent', 'New Message Sent', 'Triggers when a teammate, macro or the API sends a message.'],
  ['message_failed', 'message.failed', 'Message Failed', "Triggers when a message couldn't be delivered."],
  ['note_created', 'note.created', 'New Internal Note', 'Triggers when a teammate adds an internal note.'],
  ['conversation_created', 'conversation.created', 'New Conversation', 'Triggers when a new conversation starts.'],
  ['conversation_closed', 'conversation.closed', 'Conversation Closed', 'Triggers when a conversation is closed.'],
  ['conversation_assigned', 'conversation.assigned', 'Conversation Assigned', 'Triggers when a conversation is assigned or unassigned.'],
  ['conversation_tagged', 'conversation.tagged', 'Tag Added to Conversation', 'Triggers when tags are added to a conversation.'],
  ['conversation_updated', 'conversation.updated', 'Conversation Updated', 'Triggers when status, priority, assignee or tags change.'],
  ['contact_created', 'contact.created', 'New Contact', 'Triggers when Comms meets a new person.'],
  ['contact_updated', 'contact.updated', 'Contact Updated', "Triggers when a teammate edits a contact's details."],
];

function hookTrigger([key, event, label, description]) {
  return {
    key,
    noun: event.startsWith('contact') ? 'Contact' : event.startsWith('message') ? 'Message' : event.startsWith('note') ? 'Note' : 'Conversation',
    display: { label, description },
    operation: {
      type: 'hook',
      performSubscribe: async (z, bundle) => {
        const res = await z.request({
          url: '/hooks',
          method: 'POST',
          body: { url: bundle.targetUrl, event, source: 'zapier' },
        });
        return res.data; // { id, hook, secret } → bundle.subscribeData
      },
      performUnsubscribe: async (z, bundle) => {
        await z.request({ url: `/hooks/${bundle.subscribeData.id}`, method: 'DELETE' });
        return {};
      },
      perform: async (z, bundle) => [bundle.cleanedRequest],
      performList: async (z, bundle) => {
        const res = await z.request({ url: '/hooks/sample', params: { event } });
        return res.data;
      },
      sample: sampleFor(event),
    },
  };
}

function sampleFor(event) {
  const contact = {
    id: 'ctc_example',
    name: 'Jamie Rivera',
    company: 'Fern & Co.',
    emails: ['jamie@example.com'],
    phones: ['+15555550123'],
    attributes: {},
  };
  const conversation = {
    id: 'cnv_example',
    number: 1042,
    url: 'https://comms.example.com/inbox/cnv_example',
    status: 'open',
    priority: 'normal',
    inboxId: 'inb_example',
    isGroup: false,
    title: null,
    assignee: { id: 'usr_example', name: 'Alex Kim', email: 'alex@example.com' },
    tags: ['vip'],
    contact,
    createdAt: '2026-12-22T18:00:00.000Z',
    lastMessageAt: '2026-12-22T18:05:00.000Z',
  };
  const message = {
    id: 'msg_example',
    conversationId: 'cnv_example',
    direction: event === 'message.received' ? 'inbound' : 'outbound',
    text: 'Hi, is my order on the way?',
    sender: null,
    attachments: [],
    createdAt: '2026-12-22T18:05:00.000Z',
    status: event === 'message.failed' ? 'failed' : 'delivered',
  };
  const data = event.startsWith('contact')
    ? { contact }
    : event.startsWith('message') || event === 'note.created'
      ? { conversation, message }
      : { conversation, changes: {} };
  return { id: 'evt_example', type: event, createdAt: '2026-12-22T18:05:00.000Z', data };
}

/** Hidden polling triggers that feed dropdowns (inbox, teammate, tag). */
const LIST_TRIGGERS = [
  {
    key: 'inbox_list',
    noun: 'Inbox',
    display: { label: 'List Inboxes', description: 'Feeds the inbox dropdown.', hidden: true },
    operation: {
      perform: async (z) => (await z.request({ url: '/inboxes' })).data.inboxes,
      sample: { id: 'inb_example', name: 'Support', channel: 'imessage', isDefault: true },
    },
  },
  {
    key: 'teammate_list',
    noun: 'Teammate',
    display: { label: 'List Teammates', description: 'Feeds the assignee dropdown.', hidden: true },
    operation: {
      perform: async (z) => (await z.request({ url: '/teammates' })).data.teammates,
      sample: { id: 'usr_example', name: 'Alex Kim', email: 'alex@example.com', role: 'Agent' },
    },
  },
  {
    key: 'tag_list',
    noun: 'Tag',
    display: { label: 'List Tags', description: 'Feeds the tag dropdown.', hidden: true },
    operation: {
      // Tags are addressed by name in the API, so the dropdown's value is the name.
      perform: async (z) =>
        (await z.request({ url: '/tags' })).data.tags.map((t) => ({ id: t.name, name: t.name })),
      sample: { id: 'vip', name: 'vip' },
    },
  },
];

const TRIGGERS = EVENTS.map(hookTrigger);

module.exports = { TRIGGERS, LIST_TRIGGERS, EVENTS };
