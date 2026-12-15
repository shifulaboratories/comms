// @ts-check
'use strict';

/** @type {any} */
const offlineApi = /** @type {any} */ (window).commsConnect;
const params = new URLSearchParams(location.search);
/** @type {HTMLElement} */ (document.getElementById('server')).textContent = (
  params.get('server') || ''
).replace(/^https?:\/\//, '');
/** @type {HTMLElement} */ (document.getElementById('reason')).textContent = params.get('reason')
  ? `(${params.get('reason')})`
  : '';
/** @type {HTMLElement} */ (document.getElementById('retry')).addEventListener('click', () =>
  offlineApi.retry(),
);
/** @type {HTMLElement} */ (document.getElementById('change')).addEventListener('click', () =>
  offlineApi.change(),
);
