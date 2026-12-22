import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  NodeConnectionTypes,
  type IDataObject,
  type IHookFunctions,
  type INodeType,
  type INodeTypeDescription,
  type IWebhookFunctions,
  type IWebhookResponseData,
} from 'n8n-workflow';
import { commsRequest } from './GenericFunctions';
import { COMMS_EVENTS } from './events';

/** Accept `t=<unix>,v1=<hex>` signed within five minutes with the hook's secret. */
export function verifyCommsSignature(
  secret: string,
  raw: string,
  header: string | undefined,
  now = Date.now(),
): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300 || !parts.v1) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(String(parts.v1), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export class CommsTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Comms Trigger',
    name: 'commsTrigger',
    icon: 'file:comms.svg',
    group: ['trigger'],
    version: 1,
    subtitle: '={{$parameter["events"].join(", ")}}',
    description: 'Starts the workflow on Comms events (new texts, notes, assignments…)',
    defaults: { name: 'Comms Trigger' },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: 'commsApi', required: true }],
    webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
    properties: [
      {
        displayName: 'Events',
        name: 'events',
        type: 'multiOptions',
        options: COMMS_EVENTS,
        default: ['message.received'],
        required: true,
        description: 'Which events start the workflow',
      },
      {
        displayName: 'Verify Signature',
        name: 'verifySignature',
        type: 'boolean',
        default: true,
        description:
          'Whether to reject requests that are not signed by your Comms with this subscription\'s secret',
      },
    ],
  };

  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions): Promise<boolean> {
        const data = this.getWorkflowStaticData('node');
        if (!data.hookId) return false;
        const { hooks } = (await commsRequest.call(this, 'GET', '/hooks')) as {
          hooks: { id: string; url: string }[];
        };
        const url = this.getNodeWebhookUrl('default');
        const found = hooks.some((h) => h.id === data.hookId && h.url === url);
        if (!found) {
          delete data.hookId;
          delete data.secret;
        }
        return found;
      },
      async create(this: IHookFunctions): Promise<boolean> {
        const url = this.getNodeWebhookUrl('default');
        const events = this.getNodeParameter('events') as string[];
        const res = (await commsRequest.call(this, 'POST', '/hooks', {
          url,
          events,
          source: 'n8n',
        })) as { id: string; secret: string };
        const data = this.getWorkflowStaticData('node');
        data.hookId = res.id;
        data.secret = res.secret;
        return true;
      },
      async delete(this: IHookFunctions): Promise<boolean> {
        const data = this.getWorkflowStaticData('node');
        if (data.hookId) {
          try {
            await commsRequest.call(this, 'DELETE', `/hooks/${data.hookId}`);
          } catch {
            // Already gone (token revoked, removed in Settings): nothing to undo.
          }
          delete data.hookId;
          delete data.secret;
        }
        return true;
      },
    },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const req = this.getRequestObject() as unknown as {
      rawBody?: Buffer;
      body: IDataObject;
      headers: Record<string, string | undefined>;
    };
    if (this.getNodeParameter('verifySignature', true) as boolean) {
      const secret = String(this.getWorkflowStaticData('node').secret ?? '');
      const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
      if (!verifyCommsSignature(secret, raw, req.headers['comms-signature'])) {
        const res = this.getResponseObject();
        res.status(401).json({ error: 'Invalid signature' });
        return { noWebhookResponse: true };
      }
    }
    return { workflowData: [this.helpers.returnJsonArray([req.body])] };
  }
}
