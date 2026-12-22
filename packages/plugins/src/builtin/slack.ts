import { definePlugin, type SettingField } from '@comms/plugin-sdk';
import { slackCall, slackChannel } from '../chat/slack.js';

/** The settings every team chat app shares. */
export const CHAT_SETTINGS: SettingField[] = [
  {
    key: 'replyMode',
    label: 'A reply in the thread',
    type: 'select',
    default: 'send',
    options: [
      { value: 'send', label: 'Is sent to the customer' },
      { value: 'draft', label: 'Is saved as a draft for someone to approve' },
    ],
    help: 'Start a line with // to talk among yourselves, or with note: to save an internal note.',
  },
  {
    key: 'includeAutomated',
    label: 'Also post verification codes and automated texts',
    type: 'boolean',
    default: false,
  },
];

/**
 * Slack, both ways. Posting and threads live in ../chat/mirror.ts (this needs
 * the database, which a plugin's onEvent doesn't get); replies and buttons
 * arrive through the web app's /api/integrations/slack/events.
 */
export default definePlugin({
  manifest: {
    id: 'slack',
    name: 'Slack',
    version: '1.0.0',
    description:
      'New conversations appear in a Slack channel. Reply in the thread to text the customer back, or assign, snooze and close from there.',
    author: 'Comms',
    homepage: 'https://docs.slack.dev',
    domain: 'slack.com',
    category: 'support',
    capabilities: ['events'],
    events: ['message.received', 'message.sent', 'conversation.updated'],
    settings: [
      {
        key: 'botToken',
        label: 'Bot token',
        type: 'secret',
        required: true,
        placeholder: 'xoxb-…',
        help: 'In your Slack app: OAuth & Permissions → Install to workspace → Bot User OAuth Token.',
      },
      {
        key: 'appToken',
        label: 'App-level token',
        type: 'secret',
        placeholder: 'xapp-…',
        help: 'For Socket Mode, which works without a public address. Basic Information → App-Level Tokens → Generate, with the connections:write scope.',
      },
      {
        key: 'signingSecret',
        label: 'Signing secret',
        type: 'secret',
        help: 'Only without Socket Mode. Basic Information → App Credentials → Signing Secret.',
      },
      {
        key: 'channel',
        label: 'Channel',
        type: 'text',
        required: true,
        placeholder: '#customers',
        help: 'For a private channel, type /invite @Comms in it first.',
      },
      ...CHAT_SETTINGS,
    ],
  },

  async test(ctx) {
    const who = await slackCall<{ team: string; user: string }>(ctx, 'auth.test', {});
    await ctx.storage.delete('channel');
    const channel = await slackChannel(ctx);
    const { channel: info } = await slackCall<{ channel: { name: string; is_member?: boolean } }>(
      ctx,
      'conversations.info',
      { channel },
    );
    if (!info.is_member) {
      return { ok: false, message: `Type /invite @${who.user} in #${info.name}, then test again.` };
    }
    if (ctx.settings.appToken) {
      await slackCall(ctx, 'apps.connections.open', {}, String(ctx.settings.appToken));
    } else if (!ctx.settings.signingSecret) {
      return {
        ok: false,
        message:
          'Posting works, but replies can’t come back yet. Add an app-level token (Socket Mode) or the signing secret.',
      };
    }
    return { ok: true, message: `Connected to ${who.team}, posting in #${info.name}.` };
  },

  async onEvent() {
    // See processor.ts: chat apps are handed to the mirror instead.
  },
});
