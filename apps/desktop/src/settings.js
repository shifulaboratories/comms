// @ts-check
/** Tiny JSON settings file in the app's data folder. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * @typedef {{
 *   serverUrl: string | null,
 *   recent: string[],
 *   bounds?: { x?: number, y?: number, width: number, height: number },
 * }} Settings
 */

/** @returns {Settings} */
function defaults() {
  return { serverUrl: null, recent: [] };
}

class SettingsStore {
  /** @param {string} dir */
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    /** @type {Settings} */
    this.data = defaults();
    try {
      this.data = { ...defaults(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {
      /* first run, or a damaged file: start fresh */
    }
  }

  /** @param {Partial<Settings>} patch */
  update(patch) {
    this.data = { ...this.data, ...patch };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** Remember a server, most recent first. */
  rememberServer(/** @type {string} */ url) {
    const recent = [url, ...this.data.recent.filter((u) => u !== url)].slice(0, 5);
    this.update({ serverUrl: url, recent });
  }
}

module.exports = { SettingsStore };
