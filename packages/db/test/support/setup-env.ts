import { inject } from 'vitest';
import './context.js';

// Before any test module loads, so getDb() and getRedis() pick these up.
process.env.DATABASE_URL = inject('databaseUrl');
process.env.REDIS_URL = inject('redisUrl');
process.env.APP_SECRET ??= 'test-app-secret-0123456789abcdef';
process.env.NODE_ENV = 'test';
// No pacing between sends: the fake Mac isn't Apple.
process.env.SEND_MIN_INTERVAL_MS ??= '0';
process.env.LOG_LEVEL ??= 'fatal';
