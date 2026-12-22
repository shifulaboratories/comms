'use strict';

/** The account's Comms address without a trailing slash or /api suffix. */
function baseUrl(bundle) {
  const raw = String((bundle.authData && bundle.authData.baseUrl) || '').trim();
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withScheme.replace(/\/+$/, '').replace(/\/api(\/v1)?$/, '');
}

/** Comma-separated text → a clean array. */
function list(value) {
  if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
  if (value === undefined || value === null || value === '') return [];
  return String(value)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Drop undefined/empty-string keys so PATCH only changes what was filled in. */
function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === '') continue;
    out[k] = v;
  }
  return out;
}

module.exports = { baseUrl, list, compact };
