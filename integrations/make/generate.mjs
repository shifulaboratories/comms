/**
 * Writes the Make (make.com) custom app for Comms in the layout the Make Apps
 * Editor VS Code extension uses (`makecomapp.json` + one folder per
 * component). Run `node generate.mjs` after editing; the files are committed.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), 'app');

const EVENTS = [
  ['message.received', 'Message received'],
  ['message.sent', 'Message sent'],
  ['message.failed', 'Message failed'],
  ['note.created', 'Internal note added'],
  ['conversation.created', 'Conversation created'],
  ['conversation.updated', 'Conversation updated'],
  ['conversation.closed', 'Conversation closed'],
  ['conversation.assigned', 'Conversation assigned'],
  ['conversation.tagged', 'Tag added'],
  ['contact.created', 'Contact created'],
  ['contact.updated', 'Contact updated'],
];

const conversationId = {
  name: 'conversationId',
  type: 'text',
  label: 'Conversation',
  help: 'A conversation ID (`cnv_…`) or number (`#1042`), e.g. from the Watch Events trigger.',
  required: true,
};

/** Fields of an event, for mapping. */
const EVENT_INTERFACE = [
  { name: 'id', type: 'text', label: 'Event ID' },
  { name: 'type', type: 'text', label: 'Event type' },
  { name: 'createdAt', type: 'date', label: 'Created at' },
  {
    name: 'data',
    type: 'collection',
    label: 'Data',
    spec: [
      {
        name: 'conversation',
        type: 'collection',
        label: 'Conversation',
        spec: [
          { name: 'id', type: 'text', label: 'ID' },
          { name: 'number', type: 'number', label: 'Number' },
          { name: 'url', type: 'url', label: 'Link' },
          { name: 'status', type: 'text', label: 'Status' },
          { name: 'priority', type: 'text', label: 'Priority' },
          { name: 'inboxId', type: 'text', label: 'Inbox ID' },
          { name: 'tags', type: 'array', label: 'Tags', spec: { type: 'text' } },
          {
            name: 'assignee',
            type: 'collection',
            label: 'Assignee',
            spec: [
              { name: 'id', type: 'text', label: 'ID' },
              { name: 'name', type: 'text', label: 'Name' },
              { name: 'email', type: 'email', label: 'Email' },
            ],
          },
          { name: 'contact', type: 'collection', label: 'Contact', spec: 'contact' },
        ],
      },
      {
        name: 'message',
        type: 'collection',
        label: 'Message',
        spec: [
          { name: 'id', type: 'text', label: 'ID' },
          { name: 'direction', type: 'text', label: 'Direction' },
          { name: 'text', type: 'text', label: 'Text' },
          { name: 'status', type: 'text', label: 'Status' },
          { name: 'error', type: 'text', label: 'Error' },
          { name: 'createdAt', type: 'date', label: 'Sent at' },
        ],
      },
      { name: 'contact', type: 'collection', label: 'Contact', spec: 'contact' },
    ],
  },
];
const CONTACT_SPEC = [
  { name: 'id', type: 'text', label: 'ID' },
  { name: 'name', type: 'text', label: 'Name' },
  { name: 'company', type: 'text', label: 'Company' },
  { name: 'emails', type: 'array', label: 'Emails', spec: { type: 'email' } },
  { name: 'phones', type: 'array', label: 'Phones', spec: { type: 'text' } },
];
const withContact = (spec) =>
  spec.map((f) =>
    f.spec === 'contact'
      ? { ...f, spec: CONTACT_SPEC }
      : Array.isArray(f.spec)
        ? { ...f, spec: withContact(f.spec) }
        : f,
  );

const MODULES = [
  {
    id: 'watchEvents',
    label: 'Watch Events',
    description: 'Triggers instantly on Comms events: new texts, notes, assignments, contacts.',
    type: 'instant_trigger',
    webhook: 'events',
    communication: { output: '{{body}}', respond: { status: 200, body: 'ok' } },
    interface: withContact(EVENT_INTERFACE),
  },
  {
    id: 'sendMessage',
    label: 'Send a Message',
    description: 'Replies in a conversation from your shared number.',
    type: 'action',
    mappable: [
      conversationId,
      { name: 'body', type: 'text', label: 'Text', multiline: true, required: true },
      { name: 'scheduledFor', type: 'date', label: 'Send at', help: 'Leave empty to send now.' },
    ],
    communication: {
      url: '/conversations/{{encodeURL(parameters.conversationId)}}/messages',
      method: 'POST',
      body: { body: '{{parameters.body}}', scheduledFor: '{{parameters.scheduledFor}}' },
      response: { output: '{{body}}' },
    },
    interface: [
      { name: 'messageId', type: 'text', label: 'Message ID' },
      { name: 'queued', type: 'boolean', label: 'Queued' },
    ],
  },
  {
    id: 'startConversation',
    label: 'Text Someone New',
    description: 'Texts a phone number or iMessage email; replies in their conversation if one exists.',
    type: 'action',
    mappable: [
      { name: 'address', type: 'text', label: 'Phone or email', required: true },
      { name: 'body', type: 'text', label: 'Text', multiline: true, required: true },
      { name: 'inboxId', type: 'select', label: 'Inbox', options: 'rpc://listInboxes' },
    ],
    communication: {
      url: '/conversations',
      method: 'POST',
      body: {
        address: '{{parameters.address}}',
        body: '{{parameters.body}}',
        inboxId: '{{parameters.inboxId}}',
      },
      response: { output: '{{body}}' },
    },
    interface: [
      { name: 'conversationId', type: 'text', label: 'Conversation ID' },
      { name: 'existing', type: 'boolean', label: 'Existing conversation' },
    ],
  },
  {
    id: 'draftReply',
    label: 'Draft a Reply',
    description: 'Puts a reply in the composer for a teammate to review. Never texts the customer.',
    type: 'action',
    mappable: [
      conversationId,
      { name: 'body', type: 'text', label: 'Draft', multiline: true, required: true },
      { name: 'share', type: 'boolean', label: 'Share with the team', default: false },
    ],
    communication: {
      url: '/conversations/{{encodeURL(parameters.conversationId)}}/draft',
      method: 'POST',
      body: { body: '{{parameters.body}}', share: '{{parameters.share}}' },
      response: { output: '{{body}}' },
    },
    interface: [{ name: 'saved', type: 'boolean', label: 'Saved' }],
  },
  {
    id: 'addNote',
    label: 'Add an Internal Note',
    description: 'Adds a note only your team can see.',
    type: 'action',
    mappable: [conversationId, { name: 'body', type: 'text', label: 'Note', multiline: true, required: true }],
    communication: {
      url: '/conversations/{{encodeURL(parameters.conversationId)}}/notes',
      method: 'POST',
      body: { body: '{{parameters.body}}' },
      response: { output: '{{body}}' },
    },
    interface: [{ name: 'messageId', type: 'text', label: 'Note ID' }],
  },
  {
    id: 'tagConversation',
    label: 'Tag a Conversation',
    description: 'Adds or removes tags. Tags that do not exist yet are created.',
    type: 'action',
    mappable: [
      conversationId,
      { name: 'add', type: 'array', label: 'Tags to add', spec: { type: 'text', label: 'Tag' } },
      { name: 'remove', type: 'array', label: 'Tags to remove', spec: { type: 'text', label: 'Tag' } },
    ],
    communication: {
      url: '/conversations/{{encodeURL(parameters.conversationId)}}/tags',
      method: 'POST',
      body: { add: '{{parameters.add}}', remove: '{{parameters.remove}}', createMissing: true },
      response: { output: '{{body}}' },
    },
    interface: [{ name: 'tags', type: 'array', label: 'Tags', spec: { type: 'text' } }],
  },
  {
    id: 'updateConversation',
    label: 'Update a Conversation',
    description: 'Changes status, priority or assignee. Empty fields are left as they are.',
    type: 'action',
    mappable: [
      conversationId,
      {
        name: 'status',
        type: 'select',
        label: 'Status',
        options: [
          { label: 'Open', value: 'open' },
          { label: 'Pending', value: 'pending' },
          { label: 'Closed', value: 'closed' },
        ],
      },
      {
        name: 'priority',
        type: 'select',
        label: 'Priority',
        options: [
          { label: 'Low', value: 'low' },
          { label: 'Normal', value: 'normal' },
          { label: 'High', value: 'high' },
          { label: 'Urgent', value: 'urgent' },
        ],
      },
      { name: 'assignee', type: 'select', label: 'Assignee', options: 'rpc://listTeammates' },
    ],
    communication: {
      url: '/conversations/{{encodeURL(parameters.conversationId)}}',
      method: 'PATCH',
      body: {
        '{{...}}': "{{omit(parameters, 'conversationId')}}",
      },
      response: { output: '{{body}}' },
    },
    interface: [
      { name: 'id', type: 'text', label: 'Conversation ID' },
      { name: 'status', type: 'text', label: 'Status' },
    ],
  },
  {
    id: 'findContacts',
    label: 'Search Contacts',
    description: 'Finds contacts by name, company, phone or email.',
    type: 'search',
    mappable: [{ name: 'query', type: 'text', label: 'Name, company, phone or email', required: true }],
    communication: {
      url: '/contacts',
      method: 'GET',
      qs: { query: '{{parameters.query}}', limit: 50 },
      response: { iterate: '{{body.contacts}}', output: '{{item}}' },
    },
    interface: CONTACT_SPEC,
  },
  {
    id: 'searchConversations',
    label: 'Search Conversations',
    description: 'Full-text search across conversations.',
    type: 'search',
    mappable: [{ name: 'query', type: 'text', label: 'Search words', required: true }],
    communication: {
      url: '/conversations/search',
      method: 'GET',
      qs: { query: '{{parameters.query}}', status: 'all', limit: 50 },
      response: { iterate: '{{body.results}}', output: '{{item}}' },
    },
    interface: [
      { name: 'id', type: 'text', label: 'ID' },
      { name: 'number', type: 'number', label: 'Number' },
      { name: 'title', type: 'text', label: 'Title' },
      { name: 'status', type: 'text', label: 'Status' },
      { name: 'lastMessagePreview', type: 'text', label: 'Last message' },
    ],
  },
];

const RPCS = [
  { id: 'listInboxes', label: 'List inboxes', url: '/inboxes', iterate: '{{body.inboxes}}', label_: '{{item.name}}' },
  { id: 'listTeammates', label: 'List teammates', url: '/teammates', iterate: '{{body.teammates}}', label_: '{{ifempty(item.name; item.email)}}' },
];

function write(path, data) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

rmSync(root, { recursive: true, force: true });

write('general/base.iml.json', {
  baseUrl: '{{connection.baseUrl}}/api/v1',
  headers: { Authorization: 'Bearer {{connection.apiToken}}' },
  response: {
    error: { message: '[{{statusCode}}] {{ifempty(body.error.message; "Comms answered with an error.")}}' },
  },
  log: { sanitize: ['request.headers.authorization'] },
});

write('connections/comms/comms.params.iml.json', [
  {
    name: 'baseUrl',
    type: 'url',
    label: 'Comms address',
    help: 'The address you open Comms at, e.g. `https://comms.yourshop.com` (no trailing slash).',
    required: true,
  },
  {
    name: 'apiToken',
    type: 'password',
    label: 'API token',
    help: "Settings → API & MCP → Personal tokens. Use an admin's token so Make can subscribe to events; sending needs Full access.",
    required: true,
  },
]);
write('connections/comms/comms.communication.iml.json', {
  url: '{{parameters.baseUrl}}/api/v1/me',
  headers: { Authorization: 'Bearer {{parameters.apiToken}}' },
  response: {
    metadata: { type: 'text', value: '{{body.name}} ({{body.email}})' },
    error: { message: '[{{statusCode}}] {{body.error.message}}' },
  },
  log: { sanitize: ['request.headers.authorization'] },
});

write('webhooks/events/events.params.iml.json', [
  {
    name: 'events',
    type: 'select',
    label: 'Events',
    multiple: true,
    required: true,
    options: EVENTS.map(([value, label]) => ({ label, value })),
  },
]);
write('webhooks/events/events.attach.iml.json', {
  url: '{{connection.baseUrl}}/api/v1/hooks',
  method: 'POST',
  headers: { Authorization: 'Bearer {{connection.apiToken}}' },
  body: { url: '{{webhook.url}}', events: '{{parameters.events}}', source: 'make' },
  response: { data: { externalHookId: '{{body.id}}' } },
});
write('webhooks/events/events.detach.iml.json', {
  url: '{{connection.baseUrl}}/api/v1/hooks/{{webhook.externalHookId}}',
  method: 'DELETE',
  headers: { Authorization: 'Bearer {{connection.apiToken}}' },
});
write('webhooks/events/events.communication.iml.json', {
  output: '{{body}}',
  respond: { status: 200, body: 'ok' },
});

for (const m of MODULES) {
  write(`modules/${m.id}/${m.id}.communication.iml.json`, m.communication);
  write(`modules/${m.id}/${m.id}.mappable-params.iml.json`, m.mappable ?? []);
  write(`modules/${m.id}/${m.id}.static-params.iml.json`, []);
  write(`modules/${m.id}/${m.id}.interface.iml.json`, m.interface);
}

for (const r of RPCS) {
  write(`rpcs/${r.id}/${r.id}.communication.iml.json`, {
    url: r.url,
    method: 'GET',
    response: { iterate: r.iterate, output: { label: r.label_, value: '{{item.id}}' } },
  });
}

write('makecomapp.json', {
  fileVersion: 1,
  generalCodeFiles: { base: 'general/base.iml.json' },
  components: {
    connection: {
      comms: {
        label: 'Comms',
        connectionType: 'basic',
        codeFiles: {
          communication: 'connections/comms/comms.communication.iml.json',
          params: 'connections/comms/comms.params.iml.json',
        },
      },
    },
    webhook: {
      events: {
        label: 'Comms events',
        webhookType: 'dedicated-attached',
        connection: 'comms',
        codeFiles: {
          communication: 'webhooks/events/events.communication.iml.json',
          params: 'webhooks/events/events.params.iml.json',
          attach: 'webhooks/events/events.attach.iml.json',
          detach: 'webhooks/events/events.detach.iml.json',
        },
      },
    },
    module: Object.fromEntries(
      MODULES.map((m) => [
        m.id,
        {
          label: m.label,
          description: m.description,
          moduleType: m.type,
          connection: 'comms',
          ...(m.webhook ? { webhook: m.webhook } : {}),
          codeFiles: {
            communication: `modules/${m.id}/${m.id}.communication.iml.json`,
            mappableParams: `modules/${m.id}/${m.id}.mappable-params.iml.json`,
            staticParams: `modules/${m.id}/${m.id}.static-params.iml.json`,
            interface: `modules/${m.id}/${m.id}.interface.iml.json`,
          },
        },
      ]),
    ),
    rpc: Object.fromEntries(
      RPCS.map((r) => [
        r.id,
        {
          label: r.label,
          connection: 'comms',
          codeFiles: { communication: `rpcs/${r.id}/${r.id}.communication.iml.json` },
        },
      ]),
    ),
  },
});

console.log(`Wrote ${MODULES.length} modules, ${RPCS.length} RPCs and 1 webhook to ${root}`);
