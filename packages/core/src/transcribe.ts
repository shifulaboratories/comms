import { loadConfig } from './env.js';
import { logger } from './logger.js';

const log = logger.child({ module: 'transcribe' });

/**
 * Speech-to-text for voice memos.
 *
 * The Anthropic API cannot accept audio — there is no audio content block in
 * the Messages API — so transcription needs a second provider. Rather than
 * adopt an SDK, this talks to any OpenAI-compatible
 * `/audio/transcriptions` endpoint with plain fetch: one URL, one model
 * string. An operator already paying OpenAI changes two env vars; the default
 * points at Groq, whose free tier covers most self-hosted installs.
 *
 * Entirely optional. With no key configured, Apple's own on-device transcript
 * (extracted from the message's attributedBody) is still used — that path is
 * free and needs no configuration at all.
 */
export function isTranscriptionEnabled(): boolean {
  return Boolean(loadConfig().TRANSCRIPTION_API_KEY);
}

export interface TranscriptionResult {
  text: string;
  provider: string;
}

/**
 * Where to send audio. Saved from Settings → Workspace (encrypted key in
 * app_settings); the TRANSCRIPTION_* env vars are the fallback for installs
 * that configured it before the setting existed.
 */
export interface TranscriptionConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** One-click presets for the settings form. Any OpenAI-compatible endpoint works. */
export const TRANSCRIPTION_PRESETS = {
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe' },
} as const;

/** The env-var configuration, or null when no key is set there. */
export function envTranscriptionConfig(): TranscriptionConfig | null {
  const cfg = loadConfig();
  if (!cfg.TRANSCRIPTION_API_KEY) return null;
  return {
    apiKey: cfg.TRANSCRIPTION_API_KEY,
    baseUrl: cfg.TRANSCRIPTION_BASE_URL,
    model: cfg.TRANSCRIPTION_MODEL,
  };
}

export async function transcribeAudio(input: {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  /** Defaults to the env configuration. */
  config?: TranscriptionConfig | null;
}): Promise<TranscriptionResult | null> {
  const cfg = loadConfig();
  const target = input.config ?? envTranscriptionConfig();
  if (!target) return null;

  if (input.bytes.byteLength > cfg.TRANSCRIPTION_MAX_BYTES) {
    log.warn({ bytes: input.bytes.byteLength }, 'audio too large to transcribe; skipping');
    return null;
  }

  const form = new FormData();
  form.set('model', target.model);
  form.set('response_format', 'json');
  form.set(
    'file',
    new Blob([input.bytes as unknown as BlobPart], { type: input.mimeType }),
    input.fileName,
  );

  const url = `${target.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${target.apiKey}` },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      log.warn({ status: res.status }, 'transcription request failed');
      return null;
    }
    const data = (await res.json()) as { text?: string };
    const text = data.text?.trim();
    if (!text) return null;
    return { text, provider: target.model };
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'transcription error');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Check a key without spending audio: every OpenAI-compatible vendor serves
 * GET /models to an authenticated caller, and refuses a bad key with 401.
 */
export async function testTranscriptionConfig(
  config: TranscriptionConfig,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/models`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'The provider rejected that key.' };
    }
    if (!res.ok) return { ok: false, error: `The provider answered ${res.status}.` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Could not reach ${url}: ${(err as Error).message}` };
  }
}
