// @ts-check
'use strict';

/** @type {any} */
const outdatedApi = /** @type {any} */ (window).commsConnect;
const outdatedParams = new URLSearchParams(location.search);
/** @param {string} id @param {string} text */
const set = (id, text) => {
  /** @type {HTMLElement} */ (document.getElementById(id)).textContent = text;
};
set('server', (outdatedParams.get('server') || '').replace(/^https?:\/\//, ''));
set('serverVersion', outdatedParams.get('serverVersion') || '?');
set('needed', outdatedParams.get('needed') || '?');
/** @type {HTMLElement} */ (document.getElementById('retry')).addEventListener('click', () =>
  outdatedApi.retry(),
);
/** @type {HTMLElement} */ (document.getElementById('anyway')).addEventListener('click', () =>
  outdatedApi.openAnyway(outdatedParams.get('route') || '/inbox'),
);
/** @type {HTMLElement} */ (document.getElementById('change')).addEventListener('click', () =>
  outdatedApi.change(),
);
