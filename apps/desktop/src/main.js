// @ts-check
/**
 * Comms Desktop: the Comms inbox in its own window, for the people who answer
 * customers. The server (database, iMessage, everything) runs elsewhere,
 * usually on the office Mac with Comms for Mac; this app connects to it.
 *
 * What it adds over a browser tab: an icon in the taskbar / dock with the
 * unread count, notifications that work with the window closed, a tray icon,
 * opening at sign-in, finding the office Mac by itself, and updating itself.
 */
'use strict';

const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  nativeImage,
  shell,
  session,
  dialog,
} = require('electron');
const { SettingsStore } = require('./settings');
const { resolveServer, discover, isComms, routeFrom } = require('./servers');

const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const isLinux = process.platform === 'linux';
const RESOURCES = path.join(__dirname, '..', 'resources');
const PAGES = path.join(__dirname, 'pages');

if (isWindows) app.setAppUserModelId('com.shifulaboratories.comms.desktop');

// One window, one tray icon: a second launch just brings the first forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
}

/** @type {SettingsStore} */
let settings;
/** @type {BrowserWindow | null} */
let win = null;
/** @type {Tray | null} */
let tray = null;
let quitting = false;
let unread = 0;
/** @type {NodeJS.Timeout | null} */
let retryTimer = null;

app.whenReady().then(() => {
  settings = new SettingsStore(app.getPath('userData'));
  lockDownSessions();
  buildMenu();
  createWindow();
  if (!isMac) createTray();
  setUpUpdates();
});

app.on('before-quit', () => {
  quitting = true;
});
app.on('activate', () => showWindow());
// Closing the window keeps Comms running in the tray so notifications still
// arrive; Quit (tray menu, ⌘Q) really quits.
app.on('window-all-closed', () => {
  if (quitting) app.quit();
});

// ─── Window ──────────────────────────────────────────────────────────────────

function createWindow() {
  const b = settings.data.bounds;
  win = new BrowserWindow({
    width: b?.width ?? 1280,
    height: b?.height ?? 840,
    x: b?.x,
    y: b?.y,
    minWidth: 720,
    minHeight: 480,
    title: 'Comms',
    backgroundColor: '#17181a',
    icon: path.join(RESOURCES, 'icon.png'),
    autoHideMenuBar: !isMac,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  // Started at sign-in: stay in the tray (or dock) until someone clicks.
  const startHidden =
    process.argv.includes('--hidden') || (isMac && app.getLoginItemSettings().wasOpenedAtLogin);
  win.once('ready-to-show', () => {
    if (!startHidden || !settings.data.serverUrl) win?.show();
  });
  win.on('close', (e) => {
    if (win) settings.update({ bounds: win.getNormalBounds() });
    if (!quitting) {
      e.preventDefault();
      win?.hide();
    }
  });
  // Keep the app's name in the title bar rather than the page's "(3) Comms".
  win.on('page-title-updated', (e) => e.preventDefault());

  const contents = win.webContents;
  // Links to anywhere but the Comms server open in the normal browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (sameOrigin(url) && !url.includes('/api/')) {
      win?.loadURL(url);
    } else if (/^https?:|^mailto:|^tel:|^sms:/i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => {
    // Our own pages (the connect screen) navigate to file: and back.
    if (url.startsWith('file:') || /^https?:/i.test(url)) return;
    e.preventDefault();
    shell.openExternal(url).catch(() => {});
  });
  contents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* aborted, e.g. a redirect */) return;
    if (!settings.data.serverUrl || !sameOrigin(url)) return;
    showOffline(description);
  });

  if (settings.data.serverUrl) openServer(settings.data.serverUrl);
  else showConnect();
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** @param {string} url */
function sameOrigin(url) {
  const server = settings.data.serverUrl;
  if (!server) return false;
  try {
    return new URL(url).origin === new URL(server).origin;
  } catch {
    return false;
  }
}

/** @param {string} origin @param {string} [route] */
function openServer(origin, route = '/inbox') {
  clearRetry();
  win?.loadURL(new URL(route, origin).toString());
}

function showConnect() {
  clearRetry();
  setUnread(0);
  win?.loadFile(path.join(PAGES, 'connect.html'));
}

/** @param {string} reason */
function showOffline(reason) {
  const server = settings.data.serverUrl ?? '';
  win?.loadFile(path.join(PAGES, 'offline.html'), { query: { server, reason } });
  // Come back by itself once the server answers again.
  clearRetry();
  retryTimer = setInterval(async () => {
    if (server && (await isComms(server, { timeoutMs: 3000 }))) openServer(server);
  }, 10_000);
}

function clearRetry() {
  if (retryTimer) clearInterval(retryTimer);
  retryTimer = null;
}

// ─── Permissions ─────────────────────────────────────────────────────────────

/**
 * The Comms page may notify, use the microphone (voice notes), read what you
 * paste and go full screen on a photo. Nothing else, and nothing for any
 * other site.
 */
function lockDownSessions() {
  const allowed = new Set([
    'notifications',
    'media',
    'clipboard-read',
    'clipboard-sanitized-write',
    'fullscreen',
  ]);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = details.requestingUrl || wc.getURL();
    callback(allowed.has(permission) && sameOrigin(url));
  });
  ses.setPermissionCheckHandler(
    (_wc, permission, origin) => allowed.has(permission) && sameOrigin(origin),
  );
}

// ─── Unread badge ────────────────────────────────────────────────────────────

/** @param {number} count */
function setUnread(count) {
  unread = Math.max(0, Math.floor(Number(count) || 0));
  if (isMac || isLinux) app.setBadgeCount(unread);
  if (isWindows && win) {
    win.setOverlayIcon(
      unread > 0 ? badgeImage(unread) : null,
      unread > 0 ? `${unread} waiting` : '',
    );
  }
  if (tray) tray.setToolTip(unread > 0 ? `Comms: ${unread} waiting` : 'Comms');
}

/** A small red dot with the count, for the Windows taskbar. */
function badgeImage(/** @type {number} */ n) {
  const label = n > 99 ? '99+' : String(n);
  const size = label.length > 2 ? 11 : 13;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">
    <circle cx="16" cy="16" r="15" fill="#e5484d"/>
    <text x="16" y="21.5" font-family="Segoe UI, Arial" font-size="${size * 1.4}" font-weight="700"
      fill="#fff" text-anchor="middle">${label}</text></svg>`;
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
  );
}

// ─── Tray & menus ────────────────────────────────────────────────────────────

function createTray() {
  const icon = nativeImage.createFromPath(path.join(RESOURCES, 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Comms');
  tray.on('click', () => showWindow());
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...appMenuItems(),
      { type: 'separator' },
      { role: 'quit', label: 'Quit Comms' },
    ]),
  );
}

/** @returns {Electron.MenuItemConstructorOptions[]} */
function appMenuItems() {
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const items = [
    { label: 'Open Comms', click: () => showWindow() },
    { label: 'Change server…', click: () => (showWindow(), showConnect()) },
  ];
  if (!isLinux) {
    items.push({
      label: 'Open when I sign in',
      type: 'checkbox',
      checked: openAtLogin(),
      click: (item) => setOpenAtLogin(item.checked),
    });
  }
  if (app.isPackaged)
    items.push({ label: 'Check for updates…', click: () => checkForUpdates(true) });
  return items;
}

function buildMenu() {
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [];
  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        ...appMenuItems().slice(1),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    });
  } else {
    template.push({
      label: 'File',
      submenu: [
        ...appMenuItems().slice(1),
        { type: 'separator' },
        { role: 'quit', label: 'Quit Comms' },
      ],
    });
  }
  template.push(
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Go',
      submenu: [
        {
          label: 'Back',
          accelerator: isMac ? 'Cmd+[' : 'Alt+Left',
          click: () => win?.webContents.navigationHistory.goBack(),
        },
        {
          label: 'Forward',
          accelerator: isMac ? 'Cmd+]' : 'Alt+Right',
          click: () => win?.webContents.navigationHistory.goForward(),
        },
      ],
    },
    { role: 'windowMenu' },
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function openAtLogin() {
  return app.getLoginItemSettings().openAtLogin;
}

/** @param {boolean} on */
function setOpenAtLogin(on) {
  if (isLinux) return;
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  buildMenu();
  refreshTrayMenu();
}

// ─── Updates ─────────────────────────────────────────────────────────────────

/** @type {any} */
let updater = null;

function setUpUpdates() {
  // Unpacked (`npm start`) builds, and Linux .deb installs, update another way.
  if (!app.isPackaged) return;
  if (isLinux && !process.env.APPIMAGE) return;
  try {
    updater = require('electron-updater').autoUpdater;
  } catch {
    return;
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('error', () => {
    /* offline, or an unsigned Mac build that can't self-update: try again later */
  });
  checkForUpdates(false);
  setInterval(() => checkForUpdates(false), 6 * 60 * 60 * 1000);
}

/** @param {boolean} interactive */
async function checkForUpdates(interactive) {
  if (!updater) return;
  try {
    const result = await updater.checkForUpdatesAndNotify();
    if (interactive && !result?.isUpdateAvailable) {
      await dialog.showMessageBox({
        message: `Comms is up to date (version ${app.getVersion()}).`,
      });
    }
  } catch (err) {
    if (interactive) {
      await dialog.showMessageBox({
        type: 'warning',
        message: "Couldn't check for updates.",
        detail: String(err),
      });
    }
  }
}

// ─── Messages from the pages ─────────────────────────────────────────────────

// From the Comms web app (see preload.js).
ipcMain.on('comms:badge', (e, count) => {
  if (e.sender === win?.webContents && sameOrigin(e.senderFrame?.url ?? '')) setUnread(count);
});
ipcMain.on('comms:focus', (e) => {
  if (e.sender === win?.webContents) showWindow();
});

// From the connect and offline screens (local files only).
/** @param {Electron.IpcMainInvokeEvent} e */
const fromOwnPage = (e) => (e.senderFrame?.url ?? '').startsWith('file:');

ipcMain.handle('connect:state', (e) => {
  if (!fromOwnPage(e)) return null;
  return {
    current: settings.data.serverUrl,
    recent: settings.data.recent,
    openAtLogin: isLinux ? null : openAtLogin(),
    platform: process.platform,
  };
});
ipcMain.handle('connect:discover', async (e) => (fromOwnPage(e) ? discover() : []));
ipcMain.handle('connect:use', async (e, input, wantOpenAtLogin) => {
  if (!fromOwnPage(e)) return { ok: false };
  const origin = await resolveServer(String(input ?? ''));
  if (!origin) return { ok: false };
  settings.rememberServer(origin);
  if (typeof wantOpenAtLogin === 'boolean' && !isLinux) setOpenAtLogin(wantOpenAtLogin);
  buildMenu();
  refreshTrayMenu();
  openServer(origin, routeFrom(String(input ?? '')) ?? '/inbox');
  return { ok: true, origin };
});
ipcMain.handle('connect:retry', (e) => {
  if (!fromOwnPage(e) || !settings.data.serverUrl) return;
  openServer(settings.data.serverUrl);
});
ipcMain.handle('connect:change', (e) => {
  if (fromOwnPage(e)) showConnect();
});
