/**
 * Outside inboxes: GoHighLevel, HubSpot and Zendesk reading and sending texts
 * through a Comms inbox. See docs/connect.md.
 *
 * Off three times over: nothing exists until an admin connects an account,
 * nothing flows until they switch it on, and first texts to strangers are
 * rationed (`guard.ts`).
 */
export { VENDORS, type RelayProvider } from '@comms/connect';
export { acceptExternal } from './accept.js';
export { accessToken } from './api.js';
export { isPublicIp } from './download.js';
export {
  callbackUrl,
  collectOnce,
  createHubSpotChannel,
  finishSignIn,
  handleEvent,
  listHubSpotInboxes,
  receiveGoHighLevel,
  receiveHubSpot,
  receiveZendesk,
  saveZendesk,
  startSignIn,
  type SignInOutcome,
} from './events.js';
export { mirrorMessage, reportRefusal } from './mirror.js';
export { getOwnApp, removeOwnApp, saveOwnApp, setUpHubSpotChannel } from './own-app.js';
export { RelayError, relayRequest } from './relay-client.js';
export { enableRelay, getRelay, type Relay } from './settings.js';
export {
  createZendesk,
  enabledConnections,
  getConnection,
  HUBSPOT_SIGN_IN,
  listConnections,
  refreshConnectFlag,
  removeConnection,
  turnOffRelay,
  updateConnection,
  type ConnectionView,
} from './store.js';
export { ADAPTERS } from './providers/index.js';
export { DEFAULT_LIMITS, PROVIDER_NAME, type ConnectProvider } from './types.js';
