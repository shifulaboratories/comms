/**
 * The Comms release this build is.
 *
 * Release builds pass the tag's version in `COMMS_VERSION` (the Docker image
 * and Comms for Mac both do), so a build from a `v1.4.0` tag says 1.4.0 even
 * if someone forgot to bump package.json. Everything else falls back to the
 * version in the root package.json, which `version.test.ts` keeps in step
 * with this constant.
 */
export const PACKAGE_VERSION = '0.1.0';

export const COMMS_VERSION: string =
  (typeof process !== 'undefined' && process.env.COMMS_VERSION?.trim().replace(/^v/, '')) ||
  PACKAGE_VERSION;

/**
 * The oldest Comms Desktop (team app) this server works with. Raise it only
 * when the server stops supporting something an older team app relies on;
 * older apps then show "please update" instead of breaking.
 */
export const MIN_DESKTOP_VERSION = '0.1.0';

/**
 * "0.10.0" > "0.9.3"; a pre-release ("1.0.0-rc.1") sorts below its release.
 * Returns a negative number, zero, or a positive number, like a comparator.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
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
