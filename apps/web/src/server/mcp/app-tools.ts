import 'server-only';
import { z } from 'zod';
import { lookupContact, crmLinksForContact } from '@comms/plugins';
import { requireDbUser } from '@/lib/session';
import { findConversation } from './lookup';
import { ToolError, type ToolDefinition } from './protocol';
import { TOOLS } from './tools';
import { MORE_TOOLS } from './more-tools';
import { OPS_TOOLS } from './ops-tools';

/**
 * Tools backed by installed apps. Kept apart from the core inbox tools so
 * the apps layer can grow without touching them. With no lookup app
 * installed, `lookup_customer` simply reports that.
 */
const lookupInput = z
  .object({
    conversationId: z.string().min(1).optional(),
    contactId: z.string().min(1).optional(),
    fresh: z.boolean().default(false),
  })
  .refine((v) => v.conversationId || v.contactId, { message: 'Pass conversationId or contactId.' });

export const APP_TOOLS: ToolDefinition[] = [
  {
    name: 'lookup_customer',
    title: 'Look up the customer in connected apps',
    description:
      'What the team’s connected apps (Shopify, Stripe, HubSpot, Salesforce, Pipedrive, Attio or custom apps) know about the person in a conversation: orders, subscriptions, payments, deals, CRM record links. Use it before answering questions about an order, a charge or an account. Returns an empty list when no app is installed or nothing matched.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: {
          type: 'string',
          description: 'The conversation (id or "#1042") whose contact to look up.',
        },
        contactId: { type: 'string', description: 'Or a contact id directly.' },
        fresh: { type: 'boolean', default: false, description: 'Skip the 2-minute cache.' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async (args) => {
      await requireDbUser();
      const r = lookupInput.safeParse(args);
      if (!r.success) throw new ToolError(r.error.issues.map((i) => i.message).join('; '));
      let contactId = r.data.contactId ?? null;
      if (!contactId && r.data.conversationId) {
        const conv = await findConversation(r.data.conversationId);
        if (!conv) throw new ToolError(`No conversation with id "${r.data.conversationId}".`);
        contactId = conv.contact?.id ?? null;
        if (!contactId)
          return { apps: [], note: 'This conversation has no linked contact (it may be a group).' };
      }
      const [lookups, links] = await Promise.all([
        lookupContact(contactId!, {
          fresh: r.data.fresh,
          conversationId: r.data.conversationId ?? null,
        }),
        crmLinksForContact(contactId!),
      ]);
      return {
        apps: lookups.map((l) => ({
          app: l.name,
          found: l.cards.length > 0,
          summary: l.summary || null,
          error: l.error ?? null,
          cards: l.cards,
        })),
        crmRecords: links.map((l) => ({ app: l.pluginId, externalId: l.externalId, url: l.url })),
        ...(lookups.length === 0
          ? { note: 'No lookup apps are installed (Settings → Admin → Apps).' }
          : {}),
      };
    },
  },
];

/** Every tool the MCP endpoint and the REST API expose. */
export const ALL_TOOLS: ToolDefinition[] = [...TOOLS, ...MORE_TOOLS, ...OPS_TOOLS, ...APP_TOOLS];
