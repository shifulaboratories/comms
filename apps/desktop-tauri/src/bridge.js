// @ts-check
// What the connect and offline screens can ask the app for. The same shape as
// the Electron app's preload, so connect.js and offline.js are unchanged.
'use strict';

/** @type {any} */
const tauri = /** @type {any} */ (window).__TAURI_INTERNALS__;
/** @param {string} cmd @param {Record<string, unknown>} [args] */
const invoke = (cmd, args) => tauri.invoke(cmd, args ?? {});

/** @type {any} */ (window).commsConnect = {
  state: () => invoke('connect_state'),
  discover: () => invoke('connect_discover'),
  use: (/** @type {string} */ input, /** @type {boolean | undefined} */ openAtLogin) =>
    invoke('connect_use', { input, openAtLogin: openAtLogin ?? null }),
  retry: () => invoke('connect_retry'),
  change: () => invoke('connect_change'),
};
