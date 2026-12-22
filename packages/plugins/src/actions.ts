import { logger } from '@comms/core';
import type {
  ActionPlacement,
  ActionResult,
  Card,
  PluginActionDefinition,
  SettingsValues,
  Subject,
} from '@comms/plugin-sdk';
import { getLoaded, loadEnabled, recordError } from './store.js';
import { subjectForContact } from './subject.js';

const log = logger.child({ module: 'plugins.actions' });

/** Generous: an action may create something upstream (a payment link, a deal). */
const TIMEOUT_MS = 15_000;

export interface AvailableAction {
  installationId: string;
  pluginId: string;
  appName: string;
  domain: string | null;
  iconUrl: string | null;
  action: PluginActionDefinition;
}

/**
 * Every button the enabled apps offer, optionally for one placement. Returns
 * [] when no app with actions is installed (the default).
 */
export async function listActions(placement?: ActionPlacement): Promise<AvailableAction[]> {
  const apps = await loadEnabled('actions');
  const out: AvailableAction[] = [];
  for (const app of apps) {
    const m = app.plugin.manifest;
    for (const action of m.actions ?? []) {
      if (placement && action.placement !== placement) continue;
      out.push({
        installationId: app.installation.id,
        pluginId: m.id,
        appName: m.name,
        domain: m.domain ?? null,
        iconUrl: m.iconUrl ?? null,
        action,
      });
    }
  }
  return out;
}

export type RunActionOutcome =
  | { ok: true; result: ActionResult; appName: string; actionLabel: string }
  | { ok: false; error: string };

/** Keep what a plugin returns to sane sizes and shapes; drop anything else. */
export function sanitizeActionResult(raw: unknown): ActionResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
  const cards = Array.isArray(r.cards) ? (r.cards as Card[]).slice(0, 6) : undefined;
  const out: ActionResult = {};
  const insertText = text(r.insertText, 4000);
  const note = text(r.note, 8000);
  const toast = text(r.toast, 200);
  if (insertText) out.insertText = insertText;
  if (note) out.note = note;
  if (toast) out.toast = toast;
  if (cards?.length) out.cards = cards;
  return out;
}

/** Fill defaults, coerce types and check required inputs. Returns an error message or the values. */
export function coerceActionInput(
  action: PluginActionDefinition,
  input: Record<string, unknown>,
): { ok: true; values: SettingsValues } | { ok: false; error: string } {
  const values: SettingsValues = {};
  for (const f of action.inputs ?? []) {
    let v = input[f.key] ?? f.default;
    if (typeof v === 'string') v = v.trim();
    if (v === '' || v === undefined || v === null) {
      if (f.required) return { ok: false, error: `${f.label} is required.` };
      continue;
    }
    if (f.type === 'number') {
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n)) return { ok: false, error: `${f.label} must be a number.` };
      values[f.key] = n;
    } else if (f.type === 'boolean') {
      values[f.key] = v === true || v === 'true';
    } else if (f.type === 'select') {
      const s = String(v);
      if (!f.options?.some((o) => o.value === s))
        return { ok: false, error: `${f.label}: pick one of the options.` };
      values[f.key] = s;
    } else {
      values[f.key] = String(v).slice(0, 2000);
    }
  }
  return { ok: true, values };
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      t = setTimeout(() => reject(new Error(`${label} took longer than ${ms / 1000}s`)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

/**
 * Run one app action for a conversation. Callers (the server action) check
 * permissions and apply the result: an action never messages a customer by
 * itself — `insertText` goes to the composer for a person to send.
 */
export async function runPluginAction(input: {
  installationId: string;
  actionId: string;
  contactId: string | null;
  conversationId: string | null;
  values: Record<string, unknown>;
  user: { id: string; name: string | null; email: string } | null;
}): Promise<RunActionOutcome> {
  const app = await getLoaded(input.installationId);
  if (!app || !app.installation.enabled) return { ok: false, error: 'That app is not enabled.' };
  const m = app.plugin.manifest;
  if (!m.capabilities.includes('actions') || !app.plugin.runAction)
    return { ok: false, error: `${m.name} has no actions.` };
  const action = m.actions?.find((a) => a.id === input.actionId);
  if (!action) return { ok: false, error: `${m.name} has no action "${input.actionId}".` };
  const coerced = coerceActionInput(action, input.values);
  if (!coerced.ok) return coerced;

  const subject: Subject = (input.contactId
    ? await subjectForContact(input.contactId, input.conversationId)
    : null) ?? {
    contactId: null,
    name: null,
    company: null,
    emails: [],
    phones: [],
    conversationId: input.conversationId,
  };

  try {
    const raw = await withTimeout(
      app.plugin.runAction(app.ctx, {
        actionId: action.id,
        subject,
        conversationId: input.conversationId,
        input: coerced.values,
        user: input.user,
      }),
      TIMEOUT_MS,
      `${m.name}: ${action.label}`,
    );
    return {
      ok: true,
      result: sanitizeActionResult(raw),
      appName: m.name,
      actionLabel: action.label,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ plugin: m.id, action: action.id, err: message }, 'action failed');
    // By name, not instanceof: an app may bundle its own copy of the SDK.
    if ((err as Error)?.name !== 'ActionInputError') await recordError(app.installation.id, err);
    return { ok: false, error: message };
  }
}
