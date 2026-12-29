// @ts-check
'use strict';

/** @type {any} */
const api = /** @type {any} */ (window).commsConnect;
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const address = /** @type {HTMLInputElement} */ ($('address'));
const go = /** @type {HTMLButtonElement} */ ($('go'));
const login = /** @type {HTMLInputElement} */ ($('login'));
const rescan = /** @type {HTMLButtonElement} */ ($('rescan'));
let busy = false;

/** @type {string[]} */
let recent = [];

async function init() {
  const state = await api.state();
  if (state?.openAtLogin !== null && state?.openAtLogin !== undefined) {
    $('login-row').hidden = false;
    // First connection: suggest opening at sign-in. Later: show what it is.
    login.checked = state.current ? state.openAtLogin : true;
  }
  if (state?.current) address.value = state.current;
  recent = (state?.recent ?? []).filter((/** @type {string} */ u) => u !== state.current);
  // Installed with a server already chosen (COMMS_SERVER): connect straight away.
  if (state?.suggested && !state.current) {
    address.value = state.suggested;
    await connect(state.suggested);
  }
  await look();
}

async function look() {
  const list = $('found');
  rescan.hidden = true;
  list.textContent = '';
  const searching = el('div', 'searching');
  searching.append(el('span', 'spinner'), 'Looking for Comms…');
  list.append(searching);

  /** @type {{ name: string, url: string }[]} */
  const found = await api.discover().catch(() => []);
  list.textContent = '';
  rescan.hidden = false;

  const entries = [
    ...found.map((f) => ({ title: f.name, url: f.url, found: true })),
    ...recent
      .filter((u) => !found.some((f) => f.url === u))
      .map((u) => ({ title: 'Used before', url: u, found: false })),
  ];
  if (!entries.length) {
    const empty = el('div', 'empty');
    empty.textContent = "Didn't find Comms on this network. Paste the link from your invite below.";
    list.append(empty);
    address.focus();
    return;
  }

  // One office Mac found: make it the obvious, one-click choice.
  const single = found.length === 1;
  go.classList.toggle('primary', !single);
  for (const [i, e] of entries.entries()) {
    const b = el('button', single && i === 0 ? 'server featured' : 'server');
    b.setAttribute('type', 'button');
    const text = el('span', 'server-text');
    const name = el('span', 'server-name');
    name.textContent = e.title;
    const url = el('small');
    url.textContent = e.url.replace(/^https?:\/\//, '');
    text.append(name, url);
    const action = el('span', 'server-action');
    action.textContent = 'Connect';
    b.append(el('span', e.found ? 'dot live' : 'dot'), text, action);
    b.addEventListener('click', () => connect(e.url, b));
    list.append(b);
    if (single && i === 0) b.focus();
  }
}

/**
 * @param {string} input
 * @param {HTMLElement} [from] the server button that was clicked, if any
 */
async function connect(input, from) {
  if (busy) return;
  busy = true;
  $('error').textContent = '';
  const label = from?.querySelector('.server-action') ?? go;
  const before = label.textContent;
  label.textContent = 'Connecting…';
  go.disabled = true;
  try {
    const res = await api.use(input, $('login-row').hidden ? undefined : login.checked);
    if (!res?.ok) {
      $('error').textContent =
        "Couldn't reach Comms there. Check the link, and that you're on the office Wi-Fi (or that Remote access is on for links from outside).";
      address.focus();
    }
  } finally {
    busy = false;
    go.disabled = false;
    label.textContent = before;
  }
}

/** @param {string} tag @param {string} [className] */
function el(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (address.value.trim()) connect(address.value);
  else address.focus();
});
rescan.addEventListener('click', () => look());

init();
