// @ts-check
/**
 * Finding and checking a Comms server. No Electron here, so it runs under
 * plain `node --test`.
 */
'use strict';

/** The port Comms for Mac (and `pnpm start`) listens on unless it was taken. */
const DEFAULT_PORT = 3000;

/**
 * What someone might type, turned into the addresses worth trying, best first.
 *
 *   "mac-mini.local"        → http://mac-mini.local:3000, http://mac-mini.local
 *   "inbox.acme.com"        → https://inbox.acme.com, http://inbox.acme.com, …:3000
 *   "http://10.0.0.5:3000/" → http://10.0.0.5:3000
 *
 * @param {string} input
 * @returns {string[]}
 */
function candidateUrls(input) {
  const raw = String(input || '').trim();
  if (!raw) return [];
  if (/^https?:\/\//i.test(raw)) {
    const url = safeUrl(raw);
    return url ? [url.origin] : [];
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return []; // ftp://, file://, …
  const url = safeUrl(`http://${raw}`);
  if (!url || !url.hostname) return [];
  const host = url.hostname;
  if (url.port) {
    return unique([`http://${url.host}`, `https://${url.host}`]);
  }
  const local = isLocalHost(host);
  const list = local
    ? [`http://${host}:${DEFAULT_PORT}`, `http://${host}`, `https://${host}`]
    : [`https://${host}`, `http://${host}:${DEFAULT_PORT}`, `http://${host}`];
  return unique(list.map((u) => /** @type {URL} */ (safeUrl(u)).origin));
}

/** Hosts that are only reachable on this network: no public https to expect. */
function isLocalHost(/** @type {string} */ host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home')) {
    return true;
  }
  if (!h.includes('.') && !h.includes(':')) return true; // a bare machine name
  if (/^(10|127)\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m = /^172\.(\d+)\./.exec(h);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return h.startsWith('fe80:') || h.startsWith('fd') || h === '::1';
}

/** @returns {URL | null} */
function safeUrl(/** @type {string} */ s) {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

/** @template T @param {T[]} xs */
function unique(xs) {
  return [...new Set(xs)];
}

/**
 * Is a Comms server answering at this origin? Comms' health route says
 * `service: "comms-web"`, which tells it apart from anything else on the port.
 *
 * @param {string} origin
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch }} [opts]
 */
async function isComms(origin, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 4000);
  try {
    const res = await fetchImpl(`${origin}/api/health`, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return false;
    const body = /** @type {any} */ (await res.json().catch(() => null));
    return body?.service === 'comms-web';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The oldest Comms server this app works with. Raise it when the app starts
 * relying on something new on the server; older servers then get a clear
 * "ask whoever runs Comms to update it" screen instead of a half-working app.
 */
const MIN_SERVER_VERSION = '0.1.0';

/**
 * "0.10.0" > "0.9.3"; a pre-release sorts below its release. Same rules as
 * the server's compareVersions (packages/db/src/version.ts).
 *
 * @param {string} a @param {string} b
 */
function compareVersions(a, b) {
  /** @param {string} v */
  const parse = (v) => {
    const [core = '', pre] = String(v).trim().replace(/^v/, '').split('-', 2);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/**
 * Which version a Comms server runs, and the oldest team app it supports.
 * Servers from before the handshake (0.1.0) don't say, so absent means 0.1.0.
 * Null when the server can't be reached.
 *
 * @param {string} origin
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<{ version: string, minDesktopVersion: string } | null>}
 */
async function serverInfo(origin, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${origin}/api/health`, {
      signal: AbortSignal.timeout(opts.timeoutMs ?? 4000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = /** @type {any} */ (await res.json().catch(() => null));
    if (body?.service !== 'comms-web') return null;
    return {
      version: typeof body.version === 'string' ? body.version : '0.1.0',
      minDesktopVersion:
        typeof body.minDesktopVersion === 'string' ? body.minDesktopVersion : '0.1.0',
    };
  } catch {
    return null;
  }
}

/**
 * What to do about the versions: fine, this app needs updating, or the
 * server does.
 *
 * @param {string} appVersion
 * @param {{ version: string, minDesktopVersion: string }} server
 * @returns {'ok' | 'update-app' | 'update-server'}
 */
function compatibility(appVersion, server) {
  if (compareVersions(server.version, MIN_SERVER_VERSION) < 0) return 'update-server';
  if (compareVersions(appVersion, server.minDesktopVersion) < 0) return 'update-app';
  return 'ok';
}

/**
 * Try each address the input could mean; the first that is Comms wins.
 *
 * @param {string} input
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<string | null>} the server's origin
 */
async function resolveServer(input, opts) {
  for (const origin of candidateUrls(input)) {
    if (await isComms(origin, opts)) return origin;
  }
  return null;
}

/**
 * Comms for Mac announces itself on the local network as `_comms._tcp`.
 * Look for a few seconds and return what answered, checked.
 *
 * @param {{ waitMs?: number }} [opts]
 * @returns {Promise<{ name: string, url: string }[]>}
 */
async function discover(opts = {}) {
  /** @type {any} */
  let Bonjour;
  try {
    ({ Bonjour } = require('bonjour-service'));
  } catch {
    return [];
  }
  const bonjour = new Bonjour();
  /** @type {any[]} */
  const seen = [];
  const browser = bonjour.find({ type: 'comms' }, (/** @type {any} */ svc) => seen.push(svc));
  await new Promise((r) => setTimeout(r, opts.waitMs ?? 3000));
  browser.stop();
  bonjour.destroy();

  /** @type {Map<string, { name: string, url: string }>} */
  const found = new Map();
  for (const svc of seen) {
    const port = svc.port || DEFAULT_PORT;
    const ipv4 = (svc.addresses || []).filter((/** @type {string} */ a) =>
      /^\d+\.\d+\.\d+\.\d+$/.test(a),
    );
    // Prefer the name (survives the Mac getting a new IP), fall back to the IP
    // when this computer can't resolve .local names.
    const tries = [
      svc.host ? `http://${svc.host.replace(/\.$/, '')}:${port}` : null,
      ...ipv4.map((/** @type {string} */ a) => `http://${a}:${port}`),
    ];
    for (const origin of tries) {
      if (!origin) continue;
      if (await isComms(origin, { timeoutMs: 2500 })) {
        found.set(origin, { name: prettyName(svc), url: origin });
        break;
      }
    }
  }
  return [...found.values()];
}

function prettyName(/** @type {any} */ svc) {
  const host = String(svc.host || '')
    .replace(/\.local\.?$/, '')
    .replace(/-/g, ' ');
  return svc.name && svc.name !== 'Comms' ? svc.name : host ? `Comms on ${host}` : 'Comms';
}

/**
 * The page a pasted link points at, so an invite or a link to one
 * conversation opens there after connecting. Null for a bare address.
 *
 * @param {string} input
 * @returns {string | null}
 */
function routeFrom(input) {
  const raw = String(input || '').trim();
  const url = safeUrl(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
  if (!url) return null;
  if ((url.pathname === '/' || url.pathname === '') && !url.search) return null;
  if (url.pathname.startsWith('/api/')) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

module.exports = {
  DEFAULT_PORT,
  MIN_SERVER_VERSION,
  compareVersions,
  serverInfo,
  compatibility,
  routeFrom,
  candidateUrls,
  isLocalHost,
  isComms,
  resolveServer,
  discover,
};
