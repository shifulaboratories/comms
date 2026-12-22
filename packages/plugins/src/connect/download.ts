import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const MAX_BYTES = 25 * 1024 * 1024;

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(net, bits, 'ipv6');

export function isPublicIp(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicIp(mapped);
  const v = isIP(ip);
  return v !== 0 && !blocked.check(ip, v === 6 ? 'ipv6' : 'ipv4');
}

/** An attachment link was written by someone else: it must not reach into the local network. */
async function assertPublic(url: URL): Promise<void> {
  if (url.protocol !== 'https:') throw new Error('Attachment links must use https.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!ips.length || !ips.every(isPublicIp))
    throw new Error('Attachment link points to a private address.');
}

/** Download a file another service linked to. */
export async function downloadFile(link: string): Promise<{ bytes: Uint8Array; type: string }> {
  let url = new URL(link);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      url = new URL(next, url);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`Attachment download failed (${res.status}).`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new Error('Attachment is larger than 25 MB.');
      chunks.push(chunk);
    }
    return {
      bytes: Buffer.concat(chunks),
      type: res.headers.get('content-type')?.split(';')[0] ?? '',
    };
  }
  throw new Error('Attachment link redirects too often.');
}
