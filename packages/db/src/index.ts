export { getDb, closeDb, schema, type Database } from './client.js';
export { ensureAppSecret } from './secret.js';
export {
  getRuntimeOverrides,
  setRuntimeOverrides,
  clampRuntimeOverrides,
  resetRuntimeOverridesCache,
  type RuntimeOverrides,
} from './runtime.js';
export {
  OPTIONAL_FEATURES,
  FEATURES_SETTING_KEY,
  resolveFeatures,
  getOptionalFeatures,
  type OptionalFeatureKey,
  type OptionalFeatures,
} from './features.js';
export { recordConsent } from './consent.js';
export {
  INTEGRATION_SETTINGS_ROW,
  readStoredSettingsRow,
  writeStoredSettingsRow,
} from './stored-settings.js';
export {
  PUBLIC_URL_SETTING_KEY,
  normalizePublicUrl,
  isLocalUrl,
  pickPublicUrl,
  shouldRememberDetected,
  getStoredPublicUrl,
  setStoredPublicUrl,
  resolvePublicUrl,
  resolveWebhookBaseUrl,
  _resetPublicUrlCache,
  type StoredPublicUrl,
  type PublicUrlSource,
  type ResolvedPublicUrl,
} from './public-url.js';
export { EXPECTED_MIGRATION_COUNT } from './migrations-meta.js';
export * as tables from './schema/index.js';
export * from './schema/index.js';

// Re-export drizzle-orm query helpers so consumers don't need a direct dep.
export {
  eq,
  ne,
  and,
  or,
  not,
  inArray,
  notInArray,
  isNull,
  isNotNull,
  gt,
  gte,
  lt,
  lte,
  like,
  ilike,
  desc,
  asc,
  sql,
  count,
  countDistinct,
} from 'drizzle-orm';
