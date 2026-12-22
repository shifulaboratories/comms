import {
  COMMS_EVENT_TYPES,
  type Card,
  type CommsPlugin,
  type LookupResult,
  type PluginManifest,
  type SettingsValues,
} from './types.js';

export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

const CATEGORIES = ['commerce', 'payments', 'crm', 'support', 'productivity', 'other'];
const CAPABILITIES = ['lookup', 'crm', 'events', 'actions', 'webhooks', 'calendar'];
/** These hand the app raw requests or live settings, so they only run inside Comms. */
const IN_PROCESS_ONLY = ['webhooks', 'calendar'];
const PLACEMENTS = ['composer', 'conversation'];
const ACTION_ID = /^[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$/;
const FIELD_TYPES = ['text', 'secret', 'url', 'number', 'boolean', 'select'];

/**
 * Check a manifest is well formed. Returns a list of problems (empty when
 * valid) rather than throwing, so an install screen can show all of them.
 */
export function validateManifest(input: unknown): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return ['Manifest must be a JSON object.'];
  const m = input as Partial<PluginManifest>;
  const str = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

  if (!str(m.id) || !PLUGIN_ID_PATTERN.test(m.id!)) {
    errors.push('id must be 3–50 lowercase letters, digits or dashes (e.g. "acme-orders").');
  }
  if (!str(m.name)) errors.push('name is required.');
  if (!str(m.version)) errors.push('version is required.');
  if (!str(m.description)) errors.push('description is required.');
  if (!CATEGORIES.includes(m.category as string)) {
    errors.push(`category must be one of: ${CATEGORIES.join(', ')}.`);
  }
  if (!Array.isArray(m.capabilities) || m.capabilities.length === 0) {
    errors.push('capabilities must list at least one of: lookup, crm, events, actions.');
  } else {
    for (const c of m.capabilities) {
      if (!CAPABILITIES.includes(c)) errors.push(`Unknown capability "${String(c)}".`);
      else if (m.remote && IN_PROCESS_ONLY.includes(c)) {
        errors.push(`"${c}" is only available to apps that run inside Comms.`);
      }
    }
  }
  if (!Array.isArray(m.settings)) {
    errors.push('settings must be an array (it can be empty).');
  } else {
    const seen = new Set<string>();
    m.settings.forEach((f, i) => {
      if (!f || typeof f !== 'object') return errors.push(`settings[${i}] must be an object.`);
      if (!str(f.key) || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(f.key)) {
        errors.push(`settings[${i}].key must be an identifier.`);
      } else if (seen.has(f.key)) {
        errors.push(`settings key "${f.key}" is used twice.`);
      } else seen.add(f.key);
      if (!str(f.label)) errors.push(`settings[${i}].label is required.`);
      if (!FIELD_TYPES.includes(f.type)) {
        errors.push(`settings[${i}].type must be one of: ${FIELD_TYPES.join(', ')}.`);
      }
      if (f.type === 'select' && (!Array.isArray(f.options) || f.options.length === 0)) {
        errors.push(`settings[${i}] is a select and needs options.`);
      }
    });
  }
  if (m.events !== undefined) {
    if (!Array.isArray(m.events)) errors.push('events must be an array.');
    else
      for (const e of m.events) {
        if (!(COMMS_EVENT_TYPES as readonly string[]).includes(e)) {
          errors.push(`Unknown event "${String(e)}".`);
        }
      }
  }
  if (m.actions !== undefined) {
    if (!Array.isArray(m.actions)) errors.push('actions must be an array.');
    else {
      const seen = new Set<string>();
      m.actions.forEach((a, i) => {
        if (!a || typeof a !== 'object') return errors.push(`actions[${i}] must be an object.`);
        if (!str(a.id) || !ACTION_ID.test(a.id)) {
          errors.push(`actions[${i}].id must be lowercase letters, digits or dashes.`);
        } else if (seen.has(a.id)) {
          errors.push(`action id "${a.id}" is used twice.`);
        } else seen.add(a.id);
        if (!str(a.label)) errors.push(`actions[${i}].label is required.`);
        if (!PLACEMENTS.includes(a.placement as string)) {
          errors.push(`actions[${i}].placement must be one of: ${PLACEMENTS.join(', ')}.`);
        }
        if (a.inputs !== undefined) {
          if (!Array.isArray(a.inputs)) errors.push(`actions[${i}].inputs must be an array.`);
          else
            a.inputs.forEach((f, j) => {
              if (!f || !str(f.key) || !str(f.label) || !FIELD_TYPES.includes(f.type)) {
                errors.push(`actions[${i}].inputs[${j}] needs a key, label and type.`);
              } else if (f.type === 'secret') {
                errors.push(`actions[${i}].inputs[${j}] cannot be a secret.`);
              }
            });
        }
      });
    }
  }
  if (m.remote !== undefined) {
    if (!m.remote || !str(m.remote.url)) errors.push('remote.url is required for remote plugins.');
    else {
      try {
        const u = new URL(m.remote.url);
        const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
        if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
          errors.push('remote.url must use https.');
        }
      } catch {
        errors.push('remote.url is not a valid URL.');
      }
    }
  }
  return errors;
}

/**
 * Declare a plugin. Validates the manifest up front so a mistake fails at
 * load time with a readable message instead of at the first lookup.
 *
 *     export default definePlugin({
 *       manifest: { id: 'acme-orders', name: 'Acme', … , capabilities: ['lookup'] },
 *       async lookup(ctx, subject) { … return { cards: [...] }; },
 *     });
 */
export function definePlugin<S extends SettingsValues = SettingsValues>(
  plugin: CommsPlugin<S>,
): CommsPlugin<S> {
  const errors = validateManifest(plugin.manifest);
  const caps = plugin.manifest?.capabilities ?? [];
  if (caps.includes('lookup') && !plugin.lookup)
    errors.push('Declares "lookup" but has no lookup().');
  if (caps.includes('crm') && !plugin.crm) errors.push('Declares "crm" but has no crm hooks.');
  if (caps.includes('events') && !plugin.onEvent)
    errors.push('Declares "events" but has no onEvent().');
  if (caps.includes('actions') && !plugin.runAction)
    errors.push('Declares "actions" but has no runAction().');
  if (caps.includes('actions') && !plugin.manifest.actions?.length)
    errors.push('Declares "actions" but lists no manifest.actions.');
  if (caps.includes('webhooks') && !plugin.webhooks)
    errors.push('Declares "webhooks" but has no webhooks hooks.');
  if (caps.includes('calendar') && !plugin.busy)
    errors.push('Declares "calendar" but has no busy().');
  if (errors.length) {
    throw new Error(
      `Invalid Comms plugin "${plugin.manifest?.id ?? '?'}":\n - ${errors.join('\n - ')}`,
    );
  }
  return plugin;
}

/**
 * A plain-text line for the AI from a lookup's cards, used when the plugin
 * gave no `summary` of its own.
 */
export function summarizeCards(cards: Card[]): string {
  return cards
    .map((c) => {
      const parts = [c.title];
      if (c.subtitle) parts.push(c.subtitle);
      if (c.badge) parts.push(c.badge.label);
      for (const f of c.fields ?? []) parts.push(`${f.label}: ${f.value}`);
      if (c.items?.length) {
        parts.push(
          `${c.itemsTitle ?? 'Items'}: ` +
            c.items
              .slice(0, 5)
              .map((i) => [i.title, i.subtitle, i.meta, i.badge?.label].filter(Boolean).join(' '))
              .join('; '),
        );
      }
      return parts.join(' · ');
    })
    .join('\n');
}

export function lookupSummary(result: LookupResult): string {
  return result.summary?.trim() || summarizeCards(result.cards);
}
