// @ts-check
'use strict';

/** @type {any} */
const api = /** @type {any} */ (window).commsConnect;
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const address = /** @type {HTMLInputElement} */ ($('address'));
const go = /** @type {HTMLButtonElement} */ ($('go'));
const login = /** @type {HTMLInputElement} */ ($('login'));

async function init() {
  const state = await api.state();
  if (state?.openAtLogin !== null && state?.openAtLogin !== undefined) {
    $('login-row').hidden = false;
    // First connection: suggest opening at sign-in. Later: show what it is.
    login.checked = state.current ? state.openAtLogin : true;
  }
  if (state?.current) address.value = state.current;
  const recent = (state?.recent ?? []).filter((/** @type {string} */ u) => u !== state.current);
  await look(recent);
}

/** @param {string[]} recent */
async function look(recent) {
  const list = $('found');
  const found = await api.discover().catch(() => []);
  list.textContent = '';
  const entries = [
    ...found.map((/** @type {{name: string, url: string}} */ f) => ({ title: f.name, url: f.url })),
    ...recent
      .filter((u) => !found.some((/** @type {{url: string}} */ f) => f.url === u))
      .map((u) => ({ title: 'Used before', url: u })),
  ];
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = "Didn't find Comms on this network. Type its address below.";
    list.append(empty);
    return;
  }
  for (const e of entries) {
    const b = document.createElement('button');
    b.type = 'button';
    const name = document.createElement('span');
    name.textContent = e.title;
    const small = document.createElement('small');
    small.textContent = e.url.replace(/^https?:\/\//, '');
    b.append(name, small);
    b.addEventListener('click', () => connect(e.url));
    list.append(b);
  }
  if (entries.length === 1 && found.length === 1 && !address.value) address.value = found[0].url;
}

/** @param {string} input */
async function connect(input) {
  $('error').textContent = '';
  go.disabled = true;
  go.textContent = 'Connecting…';
  try {
    const res = await api.use(input, $('login-row').hidden ? undefined : login.checked);
    if (!res?.ok) {
      $('error').textContent =
        "Couldn't reach Comms there. Check the address, and that this computer is on the same Wi-Fi or the office Mac has Remote access turned on.";
    }
  } finally {
    go.disabled = false;
    go.textContent = 'Connect';
  }
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (address.value.trim()) connect(address.value);
});

init();
