'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AudioLines, BarChart3, Megaphone, Timer, Users } from 'lucide-react';
import type { OptionalFeatureKey, OptionalFeatures } from '@comms/db';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  backfillTranscripts,
  saveTranscriptionSettings,
  setFeature,
  type TranscriptionSettingsView,
} from '@/server/actions/features';

const ICONS: Record<OptionalFeatureKey, React.ElementType> = {
  voiceTranscription: AudioLines,
  reports: BarChart3,
  campaigns: Megaphone,
  slaPolicies: Timer,
  assignmentRules: Users,
};

/**
 * The optional features, as switches. Everything here starts off; a
 * workspace that never visits this card gets none of it, and pays for none
 * of it.
 */
export function OptionalFeaturesSettings({
  catalogue,
  state,
  transcription,
}: {
  catalogue: readonly { key: OptionalFeatureKey; label: string; description: string }[];
  state: OptionalFeatures;
  transcription: TranscriptionSettingsView;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [local, setLocal] = useState(state);

  function toggle(key: OptionalFeatureKey, enabled: boolean) {
    setLocal((s) => ({ ...s, [key]: enabled }));
    start(async () => {
      const res = await setFeature(key, enabled);
      if (!res.ok) {
        setLocal((s) => ({ ...s, [key]: !enabled }));
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {catalogue.map((f) => {
        const Icon = ICONS[f.key];
        const on = Boolean(local[f.key]);
        return (
          <div key={f.key} className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-start gap-2.5">
                <Icon className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium">{f.label}</p>
                  <p className="text-muted-foreground text-xs">{f.description}</p>
                </div>
              </div>
              <Switch
                checked={on}
                disabled={pending}
                onCheckedChange={(v) => toggle(f.key, v)}
                aria-label={f.label}
              />
            </div>
            {on && f.key === 'voiceTranscription' && <TranscriptionForm view={transcription} />}
            {on && f.key === 'reports' && (
              <p className="ml-6.5 text-muted-foreground text-xs">
                Open{' '}
                <Link className="underline" href="/reports">
                  Reports
                </Link>{' '}
                from the sidebar. People need the “View reports” permission to see it.
              </p>
            )}
            {on && f.key === 'campaigns' && (
              <p className="ml-6.5 text-muted-foreground text-xs">
                Open{' '}
                <Link className="underline" href="/campaigns">
                  Campaigns
                </Link>{' '}
                from the sidebar. Contacts subscribe by texting JOIN, by replying YES to an opt-in
                request, or when a teammate records their consent. STOP always unsubscribes.
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

function TranscriptionForm({ view }: { view: TranscriptionSettingsView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [baseUrl, setBaseUrl] = useState(view.baseUrl);
  const [model, setModel] = useState(view.model);
  const [apiKey, setApiKey] = useState('');

  function save() {
    start(async () => {
      const res = await saveTranscriptionSettings({ baseUrl, model, apiKey });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setApiKey('');
      toast.success('Speech-to-text connected');
      router.refresh();
    });
  }

  function backfill() {
    start(async () => {
      const res = await backfillTranscripts();
      if (res.ok) toast.success('Transcribing recent voice memos in the background');
      else toast.error(res.error);
    });
  }

  return (
    <div className="ml-6.5 space-y-3 rounded-md border p-3">
      <p className="text-muted-foreground text-xs">
        Any OpenAI-compatible speech-to-text endpoint works. Groq’s free tier covers most teams.
        {view.source === 'environment' && ' Currently using the key from the environment.'}
        {view.source === 'app' && view.keyHint && ` Saved key ends in …${view.keyHint}.`}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(view.presets).map(([id, p]) => (
          <Button
            key={id}
            type="button"
            size="xs"
            variant={baseUrl === p.baseUrl ? 'secondary' : 'outline'}
            onClick={() => {
              setBaseUrl(p.baseUrl);
              setModel(p.model);
            }}
          >
            {p.label}
          </Button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="stt-base">Base URL</Label>
          <Input id="stt-base" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="stt-model">Model</Label>
          <Input id="stt-model" value={model} onChange={(e) => setModel(e.target.value)} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="stt-key">API key</Label>
        <Input
          id="stt-key"
          type="password"
          autoComplete="off"
          placeholder={
            view.keyHint ? `Saved (…${view.keyHint}) — leave blank to keep` : 'Paste a key'
          }
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={save} disabled={pending}>
          Save and test
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={backfill}
          disabled={pending || view.source === 'none'}
          title="Transcribe up to 200 recent voice memos that have no text yet"
        >
          Transcribe recent memos
        </Button>
      </div>
    </div>
  );
}
