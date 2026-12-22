import { describe, expect, it, vi } from 'vitest';
import { ADAPTERS, isPublicIp } from '../src/connect/index.js';
import { downloadFile } from '../src/connect/download.js';

describe('attachment links', () => {
  it('knows private addresses, also dressed up as IPv6', () => {
    for (const ip of [
      '10.0.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.20.1.1',
      '192.168.1.5',
      '100.100.1.1',
      '0.0.0.0',
      '::1',
      '::',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      'nonsense',
    ])
      expect(isPublicIp(ip), ip).toBe(false);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111'])
      expect(isPublicIp(ip)).toBe(true);
  });

  it('never fetches one, not even through a redirect', async () => {
    const f = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/' } }),
    );
    vi.stubGlobal('fetch', f);
    await expect(downloadFile('http://8.8.8.8/x')).rejects.toThrow('https');
    await expect(downloadFile('https://10.0.0.1/x')).rejects.toThrow('private');
    expect(f).not.toHaveBeenCalled();
    await expect(downloadFile('https://8.8.8.8/x')).rejects.toThrow('private');
    expect(f).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});

describe('webhook parsing', () => {
  it('ignores anything that is not a text to send', () => {
    for (const adapter of Object.values(ADAPTERS))
      for (const junk of [
        null,
        'x',
        [],
        {},
        { type: 'Email', messageId: 'm' },
        { events: [null, {}] },
      ])
        expect(adapter.parse(junk, {})).toEqual([]);
  });

  it('reads HubSpot recipients under either spelling', () => {
    for (const key of ['deliveryIdentifier', 'deliverIdentifier'])
      expect(
        ADAPTERS.hubspot.parse(
          {
            type: 'OUTGOING_CHANNEL_MESSAGE_CREATED',
            message: {
              id: '1',
              channelAccountId: 9,
              text: 'hi',
              recipients: [{ [key]: { type: 'HS_PHONE_NUMBER', value: '+15551230001' } }],
              attachments: [{ type: 'FILE', fileId: 7 }, { type: 'QUICK_REPLIES' }],
            },
          },
          { channelAccountId: '9' },
        ),
      ).toMatchObject([{ address: '+15551230001', attachments: [{ url: 'file:7' }] }]);
  });
});
