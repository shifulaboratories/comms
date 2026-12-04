/*
 * Comms service worker.
 *
 * Deliberately tiny: it exists so Comms can be installed as an app and so a
 * click on a desktop notification focuses the open Comms window on the right
 * thread. It does not cache pages or data. The inbox is live and served from
 * your own server, so a stale offline copy would be worse than none.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/inbox';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = windows.filter((w) => new URL(w.url).origin === self.location.origin);
      const target = mine.find((w) => w.focused) || mine[0];
      if (target) {
        await target.focus();
        target.postMessage({ type: 'navigate', url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
