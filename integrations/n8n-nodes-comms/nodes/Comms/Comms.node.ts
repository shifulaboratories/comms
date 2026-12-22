import {
  NodeConnectionTypes,
  NodeOperationError,
  type IDataObject,
  type IExecuteFunctions,
  type ILoadOptionsFunctions,
  type INodeExecutionData,
  type INodePropertyOptions,
  type INodeType,
  type INodeTypeDescription,
} from 'n8n-workflow';
import { commsRequest, compact, toList } from './GenericFunctions';

const conversationId = {
  displayName: 'Conversation',
  name: 'conversationId',
  type: 'string' as const,
  default: '',
  required: true,
  placeholder: 'cnv_… or #1042',
  description: 'A conversation ID or number, e.g. from the Comms Trigger',
};

const show = (resource: string, operation: string[]) => ({
  show: { resource: [resource], operation },
});

export class Comms implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Comms',
    name: 'comms',
    icon: 'file:comms.svg',
    group: ['output'],
    version: 1,
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    description: 'Text customers and work your Comms inbox',
    defaults: { name: 'Comms' },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    usableAsTool: true,
    credentials: [{ name: 'commsApi', required: true }],
    properties: [
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'options',
        noDataExpression: true,
        options: [
          { name: 'Contact', value: 'contact' },
          { name: 'Conversation', value: 'conversation' },
          { name: 'Message', value: 'message' },
        ],
        default: 'message',
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: { show: { resource: ['message'] } },
        options: [
          { name: 'Send', value: 'send', action: 'Send a message', description: 'Reply in a conversation' },
          { name: 'Send to New Person', value: 'start', action: 'Text someone new', description: 'Text a phone number or iMessage email' },
          { name: 'Draft', value: 'draft', action: 'Draft a reply', description: 'Put a reply in the composer for a teammate to send' },
          { name: 'Add Note', value: 'note', action: 'Add an internal note' },
        ],
        default: 'send',
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: { show: { resource: ['conversation'] } },
        options: [
          { name: 'Get', value: 'get', action: 'Get a conversation' },
          { name: 'Search', value: 'search', action: 'Search conversations' },
          { name: 'Tag', value: 'tag', action: 'Add or remove tags' },
          { name: 'Update', value: 'update', action: 'Update a conversation', description: 'Change status, priority or assignee' },
        ],
        default: 'update',
      },
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: { show: { resource: ['contact'] } },
        options: [
          { name: 'Find', value: 'find', action: 'Find contacts' },
          { name: 'Update', value: 'update', action: 'Update a contact' },
        ],
        default: 'find',
      },

      // message
      { ...conversationId, displayOptions: show('message', ['send', 'draft', 'note']) },
      {
        displayName: 'Address',
        name: 'address',
        type: 'string',
        default: '',
        required: true,
        placeholder: '+1 555 555 0123',
        description: 'Phone number (any format) or iMessage email',
        displayOptions: show('message', ['start']),
      },
      {
        displayName: 'Text',
        name: 'body',
        type: 'string',
        typeOptions: { rows: 4 },
        default: '',
        required: true,
        displayOptions: { show: { resource: ['message'] } },
      },
      {
        displayName: 'Inbox Name or ID',
        name: 'inboxId',
        type: 'options',
        typeOptions: { loadOptionsMethod: 'getInboxes' },
        default: '',
        description:
          'Which number to text from. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
        displayOptions: show('message', ['start']),
      },
      {
        displayName: 'Share With Team',
        name: 'share',
        type: 'boolean',
        default: false,
        description: 'Whether to share the draft with the team for review',
        displayOptions: show('message', ['draft']),
      },

      // conversation
      { ...conversationId, displayOptions: show('conversation', ['get', 'tag', 'update']) },
      {
        displayName: 'Query',
        name: 'query',
        type: 'string',
        default: '',
        required: true,
        displayOptions: show('conversation', ['search']),
      },
      {
        displayName: 'Tags to Add',
        name: 'add',
        type: 'string',
        default: '',
        description: 'Comma-separated tag names; missing tags are created',
        displayOptions: show('conversation', ['tag']),
      },
      {
        displayName: 'Tags to Remove',
        name: 'remove',
        type: 'string',
        default: '',
        description: 'Comma-separated tag names',
        displayOptions: show('conversation', ['tag']),
      },
      {
        displayName: 'Update Fields',
        name: 'updateFields',
        type: 'collection',
        placeholder: 'Add Field',
        default: {},
        displayOptions: show('conversation', ['update']),
        options: [
          {
            displayName: 'Assignee Name or ID',
            name: 'assignee',
            type: 'options',
            typeOptions: { loadOptionsMethod: 'getTeammates' },
            default: '',
            description:
              'Choose from the list, or specify an ID or email using an <a href="https://docs.n8n.io/code/expressions/">expression</a>. Pick Unassigned to clear it.',
          },
          {
            displayName: 'Priority',
            name: 'priority',
            type: 'options',
            options: [
              { name: 'Low', value: 'low' },
              { name: 'Normal', value: 'normal' },
              { name: 'High', value: 'high' },
              { name: 'Urgent', value: 'urgent' },
            ],
            default: 'normal',
          },
          {
            displayName: 'Status',
            name: 'status',
            type: 'options',
            options: [
              { name: 'Open', value: 'open' },
              { name: 'Pending', value: 'pending' },
              { name: 'Closed', value: 'closed' },
            ],
            default: 'open',
          },
        ],
      },

      // contact
      {
        displayName: 'Query',
        name: 'query',
        type: 'string',
        default: '',
        required: true,
        description: 'Name, company, phone or email',
        displayOptions: show('contact', ['find']),
      },
      {
        displayName: 'Contact ID',
        name: 'contactId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: show('contact', ['update']),
      },
      {
        displayName: 'Update Fields',
        name: 'contactFields',
        type: 'collection',
        placeholder: 'Add Field',
        default: {},
        displayOptions: show('contact', ['update']),
        options: [
          { displayName: 'Company', name: 'company', type: 'string', default: '' },
          { displayName: 'Name', name: 'name', type: 'string', default: '' },
          {
            displayName: 'Notes',
            name: 'notes',
            type: 'string',
            typeOptions: { rows: 3 },
            default: '',
            description: 'Replaces the notes',
          },
        ],
      },
    ],
  };

  methods = {
    loadOptions: {
      async getInboxes(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
        const { inboxes } = await commsRequest.call(this, 'GET', '/inboxes');
        return (inboxes as { id: string; name: string }[]).map((i) => ({ name: i.name, value: i.id }));
      },
      async getTeammates(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
        const { teammates } = await commsRequest.call(this, 'GET', '/teammates');
        return [
          { name: 'Unassigned', value: '__unassigned' },
          ...(teammates as { id: string; name: string | null; email: string }[]).map((t) => ({
            name: t.name || t.email,
            value: t.id,
          })),
        ];
      },
    },
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const out: INodeExecutionData[] = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const resource = this.getNodeParameter('resource', i) as string;
        const operation = this.getNodeParameter('operation', i) as string;
        const result = await run.call(this, resource, operation, i);
        const rows = Array.isArray(result) ? result : [result ?? { success: true }];
        for (const json of rows) out.push({ json: json as IDataObject, pairedItem: { item: i } });
      } catch (error) {
        if (this.continueOnFail()) {
          out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
          continue;
        }
        throw error;
      }
    }
    return [out];
  }
}

async function run(
  this: IExecuteFunctions,
  resource: string,
  operation: string,
  i: number,
): Promise<IDataObject | IDataObject[]> {
  const p = <T>(name: string, fallback?: T) => this.getNodeParameter(name, i, fallback) as T;
  const conv = () => encodeURIComponent(p<string>('conversationId').trim());

  if (resource === 'message') {
    const body = p<string>('body');
    switch (operation) {
      case 'send':
        return commsRequest.call(this, 'POST', `/conversations/${conv()}/messages`, { body });
      case 'start':
        return commsRequest.call(
          this,
          'POST',
          '/conversations',
          compact({ address: p<string>('address'), body, inboxId: p<string>('inboxId', '') }),
        );
      case 'draft':
        return commsRequest.call(this, 'POST', `/conversations/${conv()}/draft`, {
          body,
          share: p<boolean>('share', false),
        });
      case 'note':
        return commsRequest.call(this, 'POST', `/conversations/${conv()}/notes`, { body });
    }
  }
  if (resource === 'conversation') {
    switch (operation) {
      case 'get':
        return commsRequest.call(this, 'GET', `/conversations/${conv()}`);
      case 'search': {
        const res = await commsRequest.call(this, 'GET', '/conversations/search', undefined, {
          query: p<string>('query'),
          status: 'all',
        });
        return res.results;
      }
      case 'tag':
        return commsRequest.call(this, 'POST', `/conversations/${conv()}/tags`, {
          add: toList(p('add', '')),
          remove: toList(p('remove', '')),
          createMissing: true,
        });
      case 'update': {
        const f = p<IDataObject>('updateFields', {});
        const patch = compact({ status: f.status, priority: f.priority, assignee: f.assignee });
        if (patch.assignee === '__unassigned') patch.assignee = null;
        if (!Object.keys(patch).length)
          throw new NodeOperationError(this.getNode(), 'Pick at least one field to update.', {
            itemIndex: i,
          });
        return commsRequest.call(this, 'PATCH', `/conversations/${conv()}`, patch);
      }
    }
  }
  if (resource === 'contact') {
    switch (operation) {
      case 'find': {
        const res = await commsRequest.call(this, 'GET', '/contacts', undefined, {
          query: p<string>('query'),
        });
        return res.contacts;
      }
      case 'update': {
        const f = p<IDataObject>('contactFields', {});
        return commsRequest.call(
          this,
          'PATCH',
          `/contacts/${encodeURIComponent(p<string>('contactId'))}`,
          compact({ name: f.name, company: f.company, notes: f.notes }),
        );
      }
    }
  }
  throw new NodeOperationError(this.getNode(), `Unknown operation ${resource}.${operation}`, {
    itemIndex: i,
  });
}
