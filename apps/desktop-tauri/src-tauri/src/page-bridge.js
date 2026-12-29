// Runs before every page in the Comms window. Only on the Comms server's own
// pages does it add anything; the app's connect / offline pages use bridge.js.
(function () {
  var own = location.protocol === 'tauri:' || location.hostname === 'tauri.localhost';
  if (own || !/^https?:$/.test(location.protocol)) return;
  var ipc = window.__TAURI_INTERNALS__;
  if (!ipc || typeof ipc.invoke !== 'function') return;
  var call = function (cmd, args) {
    try {
      return Promise.resolve(ipc.invoke(cmd, args || {})).catch(function () {});
    } catch (e) {
      return Promise.resolve();
    }
  };

  // What the web app looks for (apps/web/src/lib/desktop-notify.ts).
  Object.defineProperty(window, 'commsDesktop', {
    value: Object.freeze({
      /** Number of conversations waiting on you; 0 clears the badge. */
      setBadge: function (count) {
        call('set_badge', { count: Number(count) || 0 });
      },
      /** Show and focus the Comms window. */
      focus: function () {
        call('focus_window');
      },
    }),
  });

  // The system web views don't all show page notifications (Safari's on the
  // Mac doesn't), so every platform gets the native kind.
  function CommsNotification(title, options) {
    if (!(this instanceof CommsNotification)) throw new TypeError("Use 'new Notification()'");
    options = options || {};
    this.title = String(title);
    this.body = options.body ? String(options.body) : '';
    this.tag = options.tag || '';
    this.data = options.data === undefined ? null : options.data;
    this.icon = options.icon || '';
    this.onclick = this.onshow = this.onclose = this.onerror = null;
    var self = this;
    call('notify', { title: this.title, body: this.body }).then(function () {
      if (typeof self.onshow === 'function') self.onshow(new Event('show'));
    });
  }
  CommsNotification.prototype.close = function () {};
  CommsNotification.prototype.addEventListener = function () {};
  CommsNotification.prototype.removeEventListener = function () {};
  CommsNotification.permission = 'granted';
  CommsNotification.maxActions = 0;
  CommsNotification.requestPermission = function (cb) {
    if (typeof cb === 'function') cb('granted');
    return Promise.resolve('granted');
  };
  Object.defineProperty(window, 'Notification', {
    value: CommsNotification,
    writable: true,
    configurable: true,
  });
})();
