import { definePlugin } from '@comms/plugin-sdk';
import { teamsAdapter, teamsChannel, teamsChannelMembers } from '../chat/teams.js';
import { CHAT_SETTINGS } from './slack.js';

/** Microsoft Teams, the same shape as Slack. Replies arrive at /api/integrations/teams/messages. */
export default definePlugin({
  manifest: {
    id: 'teams',
    name: teamsAdapter.name,
    version: '1.0.0',
    description:
      'New conversations appear as posts in a Teams channel. Reply to the post to text the customer back, or assign, snooze and close from there.',
    author: 'Comms',
    homepage: 'https://learn.microsoft.com/microsoftteams/platform/',
    domain: 'teams.microsoft.com',
    category: 'support',
    capabilities: ['events'],
    events: ['message.received', 'message.sent', 'conversation.updated'],
    settings: [
      {
        key: 'appId',
        label: 'Microsoft App ID',
        type: 'text',
        required: true,
        placeholder: '00000000-0000-0000-0000-000000000000',
        help: 'On your Azure Bot, under Configuration.',
      },
      {
        key: 'tenantId',
        label: 'App tenant ID',
        type: 'text',
        required: true,
        placeholder: '00000000-0000-0000-0000-000000000000',
        help: 'Next to the App ID on the same page.',
      },
      {
        key: 'appSecret',
        label: 'Client secret',
        type: 'secret',
        required: true,
        help: 'Configuration → Manage Password → New client secret. Copy the Value, not the Secret ID.',
      },
      {
        key: 'channel',
        label: 'Channel link',
        type: 'text',
        required: true,
        placeholder: 'https://teams.microsoft.com/l/channel/…',
        help: 'In Teams, open the channel’s ⋯ menu and choose “Get link to channel”.',
      },
      ...CHAT_SETTINGS,
    ],
  },

  async test(ctx) {
    teamsChannel(ctx);
    await teamsChannelMembers(ctx);
    return { ok: true, message: 'Connected. The app can post in that channel.' };
  },

  async onEvent() {
    // See processor.ts: chat apps are handed to the mirror instead.
  },
});
