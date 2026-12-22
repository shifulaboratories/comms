import { logger } from '@comms/core';
import {
  definePlugin,
  validateManifest,
  type CommsPlugin,
  type PluginManifest,
} from '@comms/plugin-sdk';
import { BUILTIN_PLUGINS } from './builtin/index.js';

const log = logger.child({ module: 'plugins' });

/**
 * Where plugin code comes from:
 *
 *  - builtin: ships in this package (Shopify, Stripe, HubSpot, Salesforce, Pipedrive, Attio);
 *  - package: self-hosters list npm packages or file paths in COMMS_PLUGINS
 *    (comma-separated) and Comms imports them at boot;
 *  - remote: installed by manifest URL from the admin panel, runs on the
 *    author's server — see remote-client.ts. Works on every deployment.
 *
 * Every source yields the same `CommsPlugin` shape, so the runtime never
 * cares which one it is talking to.
 */
export type PluginSource = 'builtin' | 'package' | 'remote';

export interface CatalogEntry {
  manifest: PluginManifest;
  source: PluginSource;
}

let packagePlugins: Promise<CommsPlugin[]> | null = null;

function loadPackagePlugins(): Promise<CommsPlugin[]> {
  if (packagePlugins) return packagePlugins;
  const specs = (process.env.COMMS_PLUGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  packagePlugins = Promise.all(
    specs.map(async (spec) => {
      try {
        // webpackIgnore: resolved by Node at runtime, never bundled.
        const mod = (await import(/* webpackIgnore: true */ spec)) as {
          default?: unknown;
          plugin?: unknown;
        };
        const plugin = definePlugin((mod.default ?? mod.plugin) as CommsPlugin);
        if (BUILTIN_PLUGINS.some((b) => b.manifest.id === plugin.manifest.id)) {
          throw new Error(`id "${plugin.manifest.id}" is taken by a built-in app`);
        }
        return plugin;
      } catch (err) {
        log.error(
          { spec, err: err instanceof Error ? err.message : String(err) },
          'could not load plugin',
        );
        return null;
      }
    }),
  ).then((list) => list.filter((p): p is CommsPlugin => p !== null));
  return packagePlugins;
}

/** Everything installable from code (built-in + COMMS_PLUGINS). Remote apps come by URL. */
export async function codeCatalog(): Promise<CatalogEntry[]> {
  const pkgs = await loadPackagePlugins();
  return [
    ...BUILTIN_PLUGINS.map((p) => ({ manifest: p.manifest, source: 'builtin' as const })),
    ...pkgs.map((p) => ({ manifest: p.manifest, source: 'package' as const })),
  ];
}

export async function codePlugin(
  id: string,
): Promise<{ plugin: CommsPlugin; source: PluginSource } | null> {
  const builtin = BUILTIN_PLUGINS.find((p) => p.manifest.id === id);
  if (builtin) return { plugin: builtin, source: 'builtin' };
  const pkg = (await loadPackagePlugins()).find((p) => p.manifest.id === id);
  return pkg ? { plugin: pkg, source: 'package' } : null;
}

/** Fetch and validate a remote plugin's manifest. */
export async function fetchRemoteManifest(
  url: string,
  f: typeof fetch = fetch,
): Promise<PluginManifest> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('That is not a valid URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
    throw new Error('Manifest URLs must use https.');
  }
  const res = await f(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`The manifest URL answered ${res.status}.`);
  const manifest = (await res.json()) as PluginManifest;
  // A manifest without remote.url is served from its own address.
  if (manifest && typeof manifest === 'object' && !manifest.remote) manifest.remote = { url };
  const errors = validateManifest(manifest);
  if (errors.length) throw new Error(`Invalid manifest: ${errors.join(' ')}`);
  if (BUILTIN_PLUGINS.some((b) => b.manifest.id === manifest.id)) {
    throw new Error(`The id "${manifest.id}" belongs to a built-in app.`);
  }
  return manifest;
}
