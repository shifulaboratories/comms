import { definePlugin } from '@comms/plugin-sdk';

/**
 * The smallest useful Comms app: look the person up in your own system and
 * show a card. Swap the fetch for your API.
 */
export default definePlugin<{ apiKey?: string; baseUrl?: string }>({
  manifest: {
    id: 'hello-accounts',
    name: 'Hello Accounts',
    version: '1.0.0',
    description: 'Shows the customer’s account from our own back office.',
    author: 'You',
    category: 'other',
    capabilities: ['lookup'],
    settings: [
      {
        key: 'baseUrl',
        label: 'Back office URL',
        type: 'url',
        required: true,
        placeholder: 'https://admin.example.com',
      },
      { key: 'apiKey', label: 'API key', type: 'secret', required: true },
    ],
  },

  async test(ctx) {
    const res = await ctx.fetch(`${ctx.settings.baseUrl}/api/ping`, {
      headers: { authorization: `Bearer ${ctx.settings.apiKey}` },
    });
    return { ok: res.ok, message: res.ok ? 'Connected.' : `HTTP ${res.status}` };
  },

  async lookup(ctx, subject) {
    const email = subject.emails[0];
    const phone = subject.phones[0];
    if (!email && !phone) return { cards: [] };
    const q = new URLSearchParams(email ? { email } : { phone: phone! });
    const res = await ctx.fetch(`${ctx.settings.baseUrl}/api/accounts?${q}`, {
      headers: { authorization: `Bearer ${ctx.settings.apiKey}` },
    });
    if (res.status === 404) return { cards: [] };
    if (!res.ok) throw new Error(`Back office answered ${res.status}`);
    const account = (await res.json()) as {
      id: string;
      plan: string;
      seats: number;
      status: string;
    };
    return {
      cards: [
        {
          title: `Account ${account.id}`,
          url: `${ctx.settings.baseUrl}/accounts/${account.id}`,
          badge: {
            label: account.status,
            tone: account.status === 'active' ? 'success' : 'warning',
          },
          fields: [
            { label: 'Plan', value: account.plan },
            { label: 'Seats', value: String(account.seats) },
          ],
        },
      ],
      summary: `${account.plan} plan, ${account.seats} seats, ${account.status}.`,
    };
  },
});
