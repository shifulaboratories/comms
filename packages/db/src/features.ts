import { eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { appSettings } from './schema/system.js';

/**
 * Optional features: things a workspace turns on, never things it has to
 * turn off.
 *
 * Every entry here is OFF until an admin switches it on in Settings →
 * Workspace. Reading the catalogue from one place keeps the web app (which
 * shows the switches and hides the pages) and the worker (which must not do
 * the work, or spend the money, while a feature is off) agreeing on what
 * "off" means.
 */
export const OPTIONAL_FEATURES = [
  {
    key: 'voiceTranscription',
    label: 'Voice memo transcripts',
    description:
      'Turn voice memos into text with a speech-to-text provider you connect, so they are searchable and the AI can read them. Apple’s free on-device transcripts are always used when the sender’s phone made one.',
  },
  {
    key: 'reports',
    label: 'Reports',
    description:
      'Response times, volume, SLA and CSAT, and how much of the work the AI did — per teammate and per day.',
  },
  {
    key: 'campaigns',
    label: 'Campaigns',
    description:
      'Send one message to everyone who opted in. Only subscribed contacts are ever reached, STOP always wins, and every opt-in is recorded with its evidence.',
  },
  {
    key: 'slaPolicies',
    label: 'SLA policies',
    description:
      'Different response targets per priority, clocks that only run during business hours, and an at-risk warning to the assignee before a target is missed.',
  },
  {
    key: 'assignmentRules',
    label: 'Assignment rules',
    description:
      'Auto-assignment that respects people: skip teammates who paused new work or already hold their limit of open conversations, and hand a conversation to someone else when its SLA is breached.',
  },
] as const;

export type OptionalFeatureKey = (typeof OPTIONAL_FEATURES)[number]['key'];
export type OptionalFeatures = Record<OptionalFeatureKey, boolean>;

export const FEATURES_SETTING_KEY = 'optional_features';

/**
 * What is on. Anything never set is off — with one exception kept for
 * existing installs: an operator who already configured transcription through
 * TRANSCRIPTION_API_KEY keeps it working until somebody turns it off here.
 */
export function resolveFeatures(
  stored: Partial<OptionalFeatures> | null | undefined,
  env: { transcriptionKey?: boolean } = {},
): OptionalFeatures {
  const s = stored ?? {};
  return {
    voiceTranscription: s.voiceTranscription ?? Boolean(env.transcriptionKey),
    reports: s.reports ?? false,
    campaigns: s.campaigns ?? false,
    slaPolicies: s.slaPolicies ?? false,
    assignmentRules: s.assignmentRules ?? false,
  };
}

export async function getOptionalFeatures(db: Database): Promise<OptionalFeatures> {
  const row = await db.query.appSettings.findFirst({
    where: eq(appSettings.key, FEATURES_SETTING_KEY),
  });
  return resolveFeatures(row?.value as Partial<OptionalFeatures> | undefined, {
    transcriptionKey: Boolean(
      process.env.TRANSCRIPTION_API_KEY?.trim() || savedSetting('TRANSCRIPTION_API_KEY'),
    ),
  });
}

/**
 * A value saved in Settings → Admin, as loaded by @comms/core's
 * stored-settings (which this package can't import). Same globalThis slot.
 */
function savedSetting(key: string): string | undefined {
  const slot = (globalThis as unknown as Record<symbol, { values?: Record<string, string> }>)[
    Symbol.for('comms.storedSettings')
  ];
  return slot?.values?.[key];
}
