'use strict';

const { compact, list } = require('./lib');

const conversationField = {
  key: 'conversationId',
  label: 'Conversation',
  required: true,
  helpText: 'A conversation id (`cnv_…`) or number (`#1042`), e.g. from a trigger.',
};

const CREATES = [
  {
    key: 'send_message',
    noun: 'Message',
    display: {
      label: 'Send Message',
      description:
        'Reply in an existing conversation. Sends from your shared number after the usual undo delay.',
    },
    operation: {
      inputFields: [
        conversationField,
        { key: 'body', label: 'Message', required: true, type: 'text' },
        {
          key: 'scheduledFor',
          label: 'Send At',
          type: 'datetime',
          required: false,
          helpText: 'Leave empty to send now.',
        },
      ],
      perform: async (z, bundle) => {
        const { conversationId, body, scheduledFor } = bundle.inputData;
        const res = await z.request({
          url: `/conversations/${encodeURIComponent(conversationId)}/messages`,
          method: 'POST',
          body: compact({ body, scheduledFor }),
        });
        return res.data;
      },
      sample: { messageId: 'msg_example', queued: true, sendsInSeconds: 5 },
    },
  },
  {
    key: 'start_conversation',
    noun: 'Conversation',
    display: {
      label: 'Text Someone New',
      description:
        'Text a phone number or iMessage email. If you already talk to them, it replies in that conversation.',
    },
    operation: {
      inputFields: [
        { key: 'address', label: 'Phone or Email', required: true, helpText: 'Any phone format works.' },
        { key: 'body', label: 'Message', required: true, type: 'text' },
        { key: 'inboxId', label: 'Inbox', required: false, dynamic: 'inbox_list.id.name' },
      ],
      perform: async (z, bundle) => {
        const { address, body, inboxId } = bundle.inputData;
        const res = await z.request({
          url: '/conversations',
          method: 'POST',
          body: compact({ address, body, inboxId }),
        });
        return res.data;
      },
      sample: { conversationId: 'cnv_example', existing: false },
    },
  },
  {
    key: 'draft_reply',
    noun: 'Draft',
    display: {
      label: 'Draft Reply',
      description: 'Put a reply in the composer for a teammate to review and send. Never texts the customer.',
    },
    operation: {
      inputFields: [
        conversationField,
        { key: 'body', label: 'Draft', required: true, type: 'text' },
        {
          key: 'share',
          label: 'Share With the Team for Review',
          type: 'boolean',
          required: false,
          default: 'false',
        },
      ],
      perform: async (z, bundle) => {
        const { conversationId, body, share } = bundle.inputData;
        const res = await z.request({
          url: `/conversations/${encodeURIComponent(conversationId)}/draft`,
          method: 'POST',
          body: { body, share: share === true || share === 'true' },
        });
        return res.data;
      },
      sample: { saved: true },
    },
  },
  {
    key: 'add_note',
    noun: 'Note',
    display: { label: 'Add Internal Note', description: 'Add a note only your team can see.' },
    operation: {
      inputFields: [conversationField, { key: 'body', label: 'Note', required: true, type: 'text' }],
      perform: async (z, bundle) => {
        const { conversationId, body } = bundle.inputData;
        const res = await z.request({
          url: `/conversations/${encodeURIComponent(conversationId)}/notes`,
          method: 'POST',
          body: { body },
        });
        return res.data;
      },
      sample: { messageId: 'msg_example' },
    },
  },
  {
    key: 'tag_conversation',
    noun: 'Tag',
    display: { label: 'Tag Conversation', description: 'Add or remove tags on a conversation.' },
    operation: {
      inputFields: [
        conversationField,
        { key: 'add', label: 'Tags to Add', list: true, required: false, dynamic: 'tag_list.id.name' },
        { key: 'remove', label: 'Tags to Remove', list: true, required: false, dynamic: 'tag_list.id.name' },
        {
          key: 'createMissing',
          label: 'Create Tags That Don’t Exist',
          type: 'boolean',
          required: false,
          default: 'true',
        },
      ],
      perform: async (z, bundle) => {
        const { conversationId, add, remove, createMissing } = bundle.inputData;
        const res = await z.request({
          url: `/conversations/${encodeURIComponent(conversationId)}/tags`,
          method: 'POST',
          body: {
            add: list(add),
            remove: list(remove),
            createMissing: createMissing === undefined ? true : createMissing === true || createMissing === 'true',
          },
        });
        return res.data;
      },
      sample: { tags: ['vip'] },
    },
  },
  {
    key: 'update_conversation',
    noun: 'Conversation',
    display: {
      label: 'Update Conversation',
      description: 'Change status, priority or assignee. Empty fields are left as they are.',
    },
    operation: {
      inputFields: [
        conversationField,
        {
          key: 'status',
          label: 'Status',
          required: false,
          choices: { open: 'Open', pending: 'Pending', closed: 'Closed' },
        },
        {
          key: 'priority',
          label: 'Priority',
          required: false,
          choices: { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' },
        },
        {
          key: 'assignee',
          label: 'Assignee',
          required: false,
          dynamic: 'teammate_list.id.name',
          helpText: 'A teammate, their email, or `unassigned`.',
        },
      ],
      perform: async (z, bundle) => {
        const { conversationId, status, priority, assignee } = bundle.inputData;
        const res = await z.request({
          url: `/conversations/${encodeURIComponent(conversationId)}`,
          method: 'PATCH',
          body: compact({
            status,
            priority,
            assignee: assignee === 'unassigned' ? null : assignee,
          }),
        });
        return res.data;
      },
      sample: { id: 'cnv_example', status: 'closed' },
    },
  },
  {
    key: 'update_contact',
    noun: 'Contact',
    display: { label: 'Update Contact', description: "Change a contact's name, company, notes or a custom field." },
    operation: {
      inputFields: [
        { key: 'contactId', label: 'Contact', required: true, helpText: 'A contact id (`ctc_…`), e.g. from Find Contact.' },
        { key: 'name', label: 'Name', required: false },
        { key: 'company', label: 'Company', required: false },
        { key: 'notes', label: 'Notes (Replaces)', required: false, type: 'text' },
        { key: 'factKey', label: 'Custom Field Name', required: false },
        { key: 'factValue', label: 'Custom Field Value', required: false },
      ],
      perform: async (z, bundle) => {
        const { contactId, name, company, notes, factKey, factValue } = bundle.inputData;
        const res = await z.request({
          url: `/contacts/${encodeURIComponent(contactId)}`,
          method: 'PATCH',
          body: compact({
            name,
            company,
            notes,
            fact: factKey && factValue !== undefined ? { key: factKey, value: String(factValue) } : undefined,
          }),
        });
        return res.data;
      },
      sample: { id: 'ctc_example', name: 'Jamie Rivera' },
    },
  },
];

module.exports = { CREATES };
