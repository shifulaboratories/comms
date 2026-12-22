/**
 * @comms/plugins — the apps runtime.
 *
 * Nothing here runs unless an admin installs an app or adds a webhook
 * endpoint; a fresh Comms has neither.
 *
 * For other parts of Comms (AI drafting, autopilot, the MCP server) the
 * entry points are:
 *
 *   - `lookupContact(contactId)`     → cards from every enabled lookup app
 *   - `appContextForContact(id)`     → the same, as plain text for a prompt
 *   - `crmLinksForContact(id)`       → where this person lives in each CRM
 */
export { BUILTIN_PLUGINS } from './builtin/index.js';
export {
  codeCatalog,
  codePlugin,
  fetchRemoteManifest,
  type CatalogEntry,
  type PluginSource,
} from './registry.js';
export { remotePlugin } from './remote-client.js';
export {
  ACTIVE_KEY,
  clearLookupCache,
  getLoaded,
  getLoadedByPluginId,
  installPlugin,
  listInstallations,
  loadEnabled,
  publicSettings,
  refreshActiveFlag,
  refreshRemoteManifest,
  setPluginEnabled,
  splitSettings,
  uninstallPlugin,
  updatePluginSettings,
  type InstallInput,
  type LoadedPlugin,
} from './store.js';
export { subjectForContact, contactPayload } from './subject.js';
export { lookupContact, runLookups, appContextForContact, type AppLookup } from './lookup.js';
export {
  crmLinksForContact,
  pullAllCrms,
  pullFromCrm,
  pushContactToCrms,
  syncConversationToCrm,
  matchContacts,
} from './crm.js';
export {
  toPublicEvents,
  conversationPayload,
  messagePayload,
  conversationLog,
  diffFingerprints,
  eventsForChanges,
  sampleEvents,
  exampleEvent,
  wants,
} from './events.js';
export {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listWebhookEndpoints,
  recentDeliveries,
  rotateWebhookSecret,
  sendTestWebhook,
  updateWebhookEndpoint,
  validateWebhookInput,
  createHookSubscription,
  deleteHookSubscription,
  listHookSubscriptions,
  HOOK_SOURCES,
  MAX_CONSECUTIVE_FAILURES,
  type WebhookEndpointView,
} from './webhooks.js';
export * from './chat/index.js';
export {
  connectAppWebhooks,
  disconnectAppWebhooks,
  ensureAppWebhooks,
  receiveAppWebhook,
  applyInboundUpdate,
  appReminderHoldReason,
  cancelReminder,
  webhookStatus,
  type WebhookStatus,
} from './inbound.js';
export { busyTimes, type BusyTimes } from './calendar.js';
export {
  listActions,
  runPluginAction,
  sanitizeActionResult,
  coerceActionInput,
  type AvailableAction,
  type RunActionOutcome,
} from './actions.js';
export { processIntegrationJob, fanOut, type IntegrationJobLike } from './processor.js';
export * from './connect/index.js';
