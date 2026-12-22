'use strict';

/**
 * Comms for Zapier.
 *
 * Every Comms is its own server (a Mac mini, Railway, your cloud), so the
 * connection asks for the Comms address plus an API token, and every request
 * goes to that address. Triggers are instant: Comms calls Zapier through REST
 * hooks (POST/DELETE /api/v1/hooks) and supplies samples from real data.
 */

const { version: appVersion } = require('./package.json');
const { version: platformVersion } = require('zapier-platform-core');
const { TRIGGERS, LIST_TRIGGERS } = require('./triggers');
const { CREATES } = require('./creates');
const { SEARCHES } = require('./searches');
const { baseUrl } = require('./lib');

const authentication = {
  type: 'custom',
  fields: [
    {
      key: 'baseUrl',
      label: 'Comms address',
      required: true,
      type: 'string',
      helpText:
        'The address you open Comms at, e.g. `https://comms.yourshop.com`. It must be reachable from the internet (a Mac mini needs its Cloudflare Tunnel URL).',
    },
    {
      key: 'apiToken',
      label: 'API token',
      required: true,
      type: 'password',
      helpText:
        "In Comms: **Settings → API & MCP → Personal tokens → New token**. Use an admin's token so Zapier can subscribe to events. Read only is enough for triggers; actions that text customers need **Full**.",
    },
  ],
  test: async (z) => (await z.request({ url: '/me' })).data,
  connectionLabel: '{{bundle.inputData.name}} ({{bundle.inputData.email}})',
};

/** Resolve relative URLs against the account's Comms and add the token. */
function addAuth(request, z, bundle) {
  const base = baseUrl(bundle);
  if (request.url && request.url.startsWith('/')) request.url = `${base}/api/v1${request.url}`;
  request.headers = request.headers || {};
  if (bundle.authData && bundle.authData.apiToken) {
    request.headers.Authorization = `Bearer ${bundle.authData.apiToken}`;
  }
  request.headers['User-Agent'] = `Comms-Zapier/${appVersion}`;
  return request;
}

/** Turn Comms' `{ error: { message } }` into an error Zapier shows the user. */
function handleErrors(response, z) {
  if (response.status === 401) {
    throw new z.errors.RefreshAuthError(
      'Comms rejected the API token. Make a new one in Settings → API & MCP and reconnect.',
    );
  }
  if (response.status >= 400) {
    let message = `Comms answered ${response.status}.`;
    try {
      const body = typeof response.data === 'object' ? response.data : JSON.parse(response.content);
      if (body && body.error && body.error.message) message = body.error.message;
    } catch (_) {
      /* not JSON */
    }
    throw new z.errors.Error(message, response.status === 403 ? 'Forbidden' : 'CommsError', response.status);
  }
  return response;
}

module.exports = {
  version: appVersion,
  platformVersion,
  authentication,
  beforeRequest: [addAuth],
  afterResponse: [handleErrors],
  triggers: Object.fromEntries([...TRIGGERS, ...LIST_TRIGGERS].map((t) => [t.key, t])),
  creates: Object.fromEntries(CREATES.map((c) => [c.key, c])),
  searches: Object.fromEntries(SEARCHES.map((s) => [s.key, s])),
};
