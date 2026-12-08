// @ts-check
/**
 * Runs before every page in the Comms window (sandboxed, isolated).
 *
 * - On the Comms server's pages it offers `window.commsDesktop`, which the
 *   web app uses for the taskbar / dock badge and to bring this window
 *   forward when a notification is clicked. It can do nothing else.
 * - On the app's own connect / offline screens it offers `window.commsConnect`.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('commsConnect', {
    state: () => ipcRenderer.invoke('connect:state'),
    discover: () => ipcRenderer.invoke('connect:discover'),
    use: (/** @type {string} */ input, /** @type {boolean | undefined} */ openAtLogin) =>
      ipcRenderer.invoke('connect:use', input, openAtLogin),
    retry: () => ipcRenderer.invoke('connect:retry'),
    change: () => ipcRenderer.invoke('connect:change'),
    update: () => ipcRenderer.send('comms:update'),
    openAnyway: (/** @type {string} */ route) => ipcRenderer.invoke('connect:open-anyway', route),
  });
} else {
  contextBridge.exposeInMainWorld('commsDesktop', {
    /** Number of conversations waiting on you; 0 clears the badge. */
    setBadge: (/** @type {number} */ count) => ipcRenderer.send('comms:badge', Number(count) || 0),
    /** Show and focus the Comms window. */
    focus: () => ipcRenderer.send('comms:focus'),
    /** This app's version, so the server can say when it is too old. */
    version: ipcRenderer.sendSync('comms:version'),
    /** Download and install the latest version, then restart. */
    update: () => ipcRenderer.send('comms:update'),
  });
}
