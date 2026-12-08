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
export { EXPECTED_MIGRATION_COUNT } from './migrations-meta.js';
export { COMMS_VERSION, PACKAGE_VERSION, MIN_DESKTOP_VERSION, compareVersions } from './version.js';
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
