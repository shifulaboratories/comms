import { afterEach, describe, it, expect } from 'vitest';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { validateManifest } from '@comms/plugin-sdk';
import slack from '../src/builtin/slack';
import teams from '../src/builtin/teams';
import {
  escapeSlack,
  signSlackRequest,
  slackCard,
  slackCreateUrl,
  slackManifest,
  slackToPlain,
  verifySlackRequest,
} from '../src/chat/slack';
import {
  _resetTeamsCaches,
  escapeTeams,
  parseTeamsChannel,
  parseTeamsThread,
  teamsCard,
  teamsToPlain,
  verifyTeamsRequest,
} from '../src/chat/teams';
import type { ConversationCard } from '../src/chat/types';

const card: ConversationCard = {
  name: 'Ada *L*',
  detail: '+15551234567 · Support · #7',
  opening: 'Is <!channel> my order *ready*?',
  status: 'open',
  priority: 'urgent',
  assignee: null,
  url: 'https://comms.test/inbox/conv_1',
};

describe('app manifests', () => {
  it('are valid', () => {
    expect(validateManifest(slack.manifest)).toEqual([]);
    expect(validateManifest(teams.manifest)).toEqual([]);
  });
});

describe('Slack text', () => {
  it('reads what was typed from the rich text blocks', () => {
    const text = slackToPlain(
      {
        text: 'ignored :tada:',
        blocks: [
          {
            type: 'rich_text',
            elements: [
              {
                type: 'rich_text_section',
                elements: [
                  { type: 'text', text: 'Ready ' },
                  { type: 'emoji', name: 'tada', unicode: '1f389' },
                  { type: 'emoji', name: 'thumbsup', unicode: '1f44d-1f3fd' },
                  { type: 'text', text: ' see ' },
                  { type: 'link', url: 'https://a.test/x', text: 'your order' },
                  { type: 'text', text: ' ask ' },
                  { type: 'user', user_id: 'U1' },
                ],
              },
              {
                type: 'rich_text_list',
                style: 'ordered',
                elements: [
                  { type: 'rich_text_section', elements: [{ type: 'text', text: 'one' }] },
                  { type: 'rich_text_section', elements: [{ type: 'text', text: 'two' }] },
                ],
              },
            ],
          },
        ],
      },
      () => 'Sam',
    );
    expect(text).toBe('Ready 🎉👍🏽 see your order (https://a.test/x) ask Sam\n1. one\n2. two');
  });

  it('falls back to the text field', () => {
    expect(
      slackToPlain(
        {
          text: 'A &amp; B &lt;3 <https://a.test> <https://a.test/o|order> <http://a.test|a.test> <!here> <@U1>',
        },
        () => 'Sam',
      ),
    ).toBe('A & B <3 https://a.test order (https://a.test/o) a.test  Sam');
  });

  it('cannot be made to ping the channel by a customer', () => {
    expect(escapeSlack('<!channel> a & b')).toBe('&lt;!channel&gt; a &amp; b');
    const { blocks, text } = slackCard(card);
    expect(text).not.toContain('<!channel>');
    // The customer's words go in as plain_text, where Slack parses nothing.
    expect(blocks[1]).toMatchObject({ text: { type: 'plain_text', text: card.opening } });
  });
});

describe('Slack request signing', () => {
  const now = Date.now();
  const ts = String(Math.floor(now / 1000));
  const headers = (secret: string, t = ts) => ({
    timestamp: t,
    signature: signSlackRequest(secret, t, 'body'),
  });

  it("matches Slack's documented example", () => {
    expect(
      signSlackRequest(
        '8f742231b10e8888abcd99yyyzzz85a5',
        '1531420618',
        'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c',
      ),
    ).toBe('v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503');
  });

  it('accepts a genuine request and nothing else', () => {
    expect(verifySlackRequest(['s'], headers('s'), 'body', now)).toBe(true);
    expect(verifySlackRequest(['', 's'], headers('s'), 'body', now)).toBe(true);
    expect(verifySlackRequest(['s'], headers('s'), 'changed', now)).toBe(false);
    expect(verifySlackRequest(['s'], headers('other'), 'body', now)).toBe(false);
    // No secret saved yet must not mean "signed with an empty secret".
    expect(verifySlackRequest([''], headers(''), 'body', now)).toBe(false);
    expect(verifySlackRequest(['s'], headers('s', String(Number(ts) - 600)), 'body', now)).toBe(
      false,
    );
    expect(verifySlackRequest(['s'], { timestamp: null, signature: null }, 'body', now)).toBe(
      false,
    );
  });
});

describe('Slack app manifest', () => {
  it('uses Socket Mode without an address, and the events URL with one', () => {
    const socket = slackManifest(null);
    expect(socket.settings.socket_mode_enabled).toBe(true);
    expect(socket.settings.event_subscriptions).not.toHaveProperty('request_url');
    const http = slackManifest('https://comms.test/');
    expect(http.settings.socket_mode_enabled).toBe(false);
    expect(http.settings.interactivity).toEqual({
      is_enabled: true,
      request_url: 'https://comms.test/api/integrations/slack/events',
    });
    const url = new URL(slackCreateUrl(null));
    expect(JSON.parse(url.searchParams.get('manifest_json')!)).toEqual(socket);
  });
});

describe('Teams parsing', () => {
  it('takes the channel from a link or an id', () => {
    const id = '19:abc123@thread.tacv2';
    expect(parseTeamsChannel(id)).toBe(id);
    expect(
      parseTeamsChannel(
        `https://teams.microsoft.com/l/channel/${encodeURIComponent(id)}/General?groupId=g&tenantId=t`,
      ),
    ).toBe(id);
    expect(parseTeamsChannel('General')).toBeNull();
    expect(parseTeamsChannel('https://x.test/l/channel/%E0%A4%A/x')).toBeNull();
  });

  it('splits a thread id', () => {
    expect(parseTeamsThread('19:a@thread.tacv2;messageid=12')).toEqual({
      channelId: '19:a@thread.tacv2',
      threadId: '12',
    });
    expect(parseTeamsThread('a:personal-chat')).toBeNull();
  });

  it('reads a reply without the bot mention', () => {
    expect(
      teamsToPlain({
        text: '<at>Comms</at> tell <at>Sam</at> 5 &lt; 6&nbsp;ok',
        recipient: { id: '28:bot' },
        entities: [
          { type: 'mention', text: '<at>Comms</at>', mentioned: { id: '28:bot' } },
          { type: 'mention', text: '<at>Sam</at>', mentioned: { id: '29:sam' } },
        ],
      }),
    ).toBe('tell Sam 5 < 6 ok');
  });

  it("shows a customer's characters as typed", () => {
    expect(escapeTeams('*hi* <b>\nx')).toBe('\\*hi\\* &lt;b&gt;\n\nx');
    expect(teamsCard({ ...card, status: 'closed' }).attachments[0]!.content.actions).toMatchObject([
      { title: 'Assign to me' },
      { title: 'Reopen' },
      { type: 'Action.OpenUrl' },
    ]);
  });
});

describe('Teams request verification', () => {
  afterEach(() => _resetTeamsCaches());
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', endorsements: ['msteams'] };
  const keys = (list: object[]) => (async () => Response.json({ keys: list })) as typeof fetch;
  const activity = { serviceUrl: 'https://smba.test/amer/', channelId: 'msteams' };
  const now = Date.now();
  const good = {
    iss: 'https://api.botframework.com',
    aud: 'app-1',
    exp: now / 1000 + 600,
    nbf: now / 1000 - 10,
    serviceurl: activity.serviceUrl,
  };
  function token(claims: object, header: object = { alg: 'RS256', kid: 'k1' }) {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const body = `${enc(header)}.${enc(claims)}`;
    return `Bearer ${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
  }
  const check = (auth: string | null, a = activity, list: object[] = [jwk]) =>
    verifyTeamsRequest(auth, a, 'app-1', keys(list), now);

  it('accepts a token from the Bot Connector for this bot', async () => {
    expect(await check(token(good))).toBe(true);
  });

  it('refuses everything else', async () => {
    expect(await check(null)).toBe(false);
    expect(await check('Bearer nonsense')).toBe(false);
    expect(await check(token({ ...good, aud: 'someone-elses-bot' }))).toBe(false);
    expect(await check(token({ ...good, iss: 'https://evil.test' }))).toBe(false);
    expect(await check(token({ ...good, exp: now / 1000 - 3600 }))).toBe(false);
    expect(await check(token(good), { ...activity, serviceUrl: 'https://evil.test/' })).toBe(false);
    expect(await check(token(good, { alg: 'none', kid: 'k1' }))).toBe(false);
    expect(await check(token(good, { alg: 'RS256', kid: 'unknown' }))).toBe(false);
    const [h, , s] = token(good).split('.');
    const forged = Buffer.from(JSON.stringify({ ...good, extra: 1 })).toString('base64url');
    expect(await check(`${h}.${forged}.${s}`)).toBe(false);
  });

  it('requires the key to be endorsed for Teams', async () => {
    expect(await check(token(good), activity, [{ ...jwk, endorsements: ['webchat'] }])).toBe(false);
  });
});
