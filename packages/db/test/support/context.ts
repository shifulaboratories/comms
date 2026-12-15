// What the global setup hands every test file (see global-setup.ts).
declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
    /** JSON: table name → the rows a freshly migrated database starts with. */
    seedRows: string;
  }
}

export {};
