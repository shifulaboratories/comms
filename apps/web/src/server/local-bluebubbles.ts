import { readFileSync } from 'node:fs';

/**
 * BlueBubbles running on the same Mac as Comms.
 *
 * The Comms Mac app finds BlueBubbles on the machine it runs on, reads the
 * password BlueBubbles saved, and writes both to a small JSON file (mode 0600)
 * whose path it passes in COMMS_LOCAL_BLUEBUBBLES_FILE. Comms reads the file on
 * each request rather than at boot, because BlueBubbles is usually set up after
 * Comms has started. Outside the Mac app the variable is unset and this is a
 * no-op.
 *
 * The password never goes to the browser: the setup page only learns that a
 * local server exists, and the connect action reads the file again server-side.
 */
export interface LocalBlueBubbles {
  serverUrl: string;
  password: string;
}

export function parseLocalBlueBubbles(raw: string): LocalBlueBubbles | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const { serverUrl, password } = data as Record<string, unknown>;
  if (typeof serverUrl !== 'string' || typeof password !== 'string') return null;
  const url = serverUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/.test(url) || !password.trim()) return null;
  return { serverUrl: url, password: password.trim() };
}

export function readLocalBlueBubbles(
  file: string | undefined = process.env.COMMS_LOCAL_BLUEBUBBLES_FILE,
): LocalBlueBubbles | null {
  if (!file) return null;
  try {
    return parseLocalBlueBubbles(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
