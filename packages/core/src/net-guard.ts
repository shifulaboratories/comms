import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Guards for URLs that the server fetches on behalf of someone who is not an
 * operator (an OAuth client id metadata document, for example). Without them a
 * stranger could make Comms probe its own network: the database, Redis, a
 * cloud metadata endpoint, the BlueBubbles server on the LAN.
 */

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT (Tailscale lives here)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
];

function v4Private(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base) & mask);
  });
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  const kind = isIP(ip);
  if (kind === 4) return v4Private(ip);
  if (kind !== 6) return true; // not an address at all: refuse rather than guess
  if (ip === '::' || ip === '::1') return true;
  // IPv4-mapped / translated (::ffff:10.0.0.1, ::ffff:a00:1).
  const mapped = /^(?:0*:)*:?ffff:(?:0+:)?(.+)$/.exec(ip);
  if (mapped) {
    const tail = mapped[1]!;
    if (isIP(tail) === 4) return v4Private(tail);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hex) {
      const n = (parseInt(hex[1]!, 16) << 16) | parseInt(hex[2]!, 16);
      return v4Private([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
    }
    return true;
  }
  const first = parseInt(ip.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (first === 0x2001 && parseInt(ip.split(':')[1] || '0', 16) === 0xdb8) return true; // docs
  if (first === 0x64 && ip.startsWith('64:ff9b:')) return true; // NAT64 can reach private v4
  return false;
}

export class UnsafeUrlError extends Error {}

type Resolver = (host: string) => Promise<string[]>;

const defaultResolver: Resolver = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((r) => r.address);

/**
 * Refuse a URL unless it is https (or http when allowed) and every address its
 * host resolves to is public. Call it right before the fetch.
 *
 * DNS can still change between this check and the fetch; pairing it with
 * `redirect: 'error'` and a short timeout keeps what's left of that window
 * small enough for metadata-document fetches.
 */
export async function assertPublicUrl(
  raw: string,
  opts: { allowHttp?: boolean; resolve?: Resolver } = {},
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError('Not a valid URL.');
  }
  const okProtocol = url.protocol === 'https:' || (opts.allowHttp && url.protocol === 'http:');
  if (!okProtocol) throw new UnsafeUrlError('Only https URLs are allowed.');
  if (url.username || url.password)
    throw new UnsafeUrlError('URLs with credentials are not allowed.');

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new UnsafeUrlError('That host is not reachable from the internet.');
  }
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = await (opts.resolve ?? defaultResolver)(host);
    } catch {
      throw new UnsafeUrlError('That host does not resolve.');
    }
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new UnsafeUrlError('That host is not reachable from the internet.');
  }
  return url;
}
