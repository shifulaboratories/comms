'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AudioLines, Brain, Github, HardDrive, LogIn } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { saveIntegrationSettings, testFileStorage } from '@/server/actions/system';
import type { SettingView } from '@/server/stored-settings';
import type { StoredSettingGroup, StoredSettingKey } from '@comms/core';

export type StoredSettingsView = Record<StoredSettingKey, SettingView>;

interface Field {
  key: StoredSettingKey;
  label: string;
  placeholder?: string;
  hint?: string;
}

interface Section {
  group: StoredSettingGroup;
  title: string;
  icon: LucideIcon;
  blurb: string;
  fields: Field[];
  /** Extra how-to line, given the public URL. */
  howTo?: (publicUrl: string) => React.ReactNode;
}

const SECTIONS: Section[] = [
  {
    group: 'storage',
    title: 'Photos & files',
    icon: HardDrive,
    blurb:
      'Any S3-compatible bucket: Cloudflare R2, Railway Storage, Supabase Storage, AWS S3 or MinIO. Needed to keep photos and attachments.',
    fields: [
      {
        key: 'S3_ENDPOINT',
        label: 'Endpoint',
        placeholder: 'https://<account>.r2.cloudflarestorage.com',
      },
      { key: 'S3_BUCKET', label: 'Bucket', placeholder: 'comms' },
      { key: 'S3_ACCESS_KEY_ID', label: 'Access key ID' },
      { key: 'S3_SECRET_ACCESS_KEY', label: 'Secret access key' },
      { key: 'S3_REGION', label: 'Region', placeholder: 'auto', hint: 'Leave empty for auto.' },
      {
        key: 'S3_FORCE_PATH_STYLE',
        label: 'Path-style URLs',
        placeholder: 'true',
        hint: 'true for R2, MinIO and Railway; false for AWS.',
      },
    ],
  },
  {
    group: 'google',
    title: 'Sign in with Google',
    icon: LogIn,
    blurb: 'Lets teammates sign in with their Google account.',
    fields: [
      { key: 'GOOGLE_CLIENT_ID', label: 'Client ID', placeholder: '….apps.googleusercontent.com' },
      { key: 'GOOGLE_CLIENT_SECRET', label: 'Client secret' },
    ],
    howTo: (url) => (
      <>
        In Google Cloud → APIs &amp; Services → Credentials, create an OAuth client (Web
        application) with this redirect URI:{' '}
        <span className="break-all font-mono">{url}/api/auth/callback/google</span>
      </>
    ),
  },
  {
    group: 'github',
    title: 'Sign in with GitHub',
    icon: Github,
    blurb: 'Lets teammates sign in with their GitHub account.',
    fields: [
      { key: 'GITHUB_ID', label: 'Client ID' },
      { key: 'GITHUB_SECRET', label: 'Client secret' },
    ],
    howTo: (url) => (
      <>
        In GitHub → Settings → Developer settings → OAuth Apps, create an app with this callback
        URL: <span className="break-all font-mono">{url}/api/auth/callback/github</span>
      </>
    ),
  },
  {
    group: 'transcription',
    title: 'Voice memo transcription',
    icon: AudioLines,
    blurb:
      "Turns voice memos into text when the sender's iPhone didn't. Any OpenAI-compatible speech-to-text service works; Groq is fast and cheap.",
    fields: [
      { key: 'TRANSCRIPTION_API_KEY', label: 'API key' },
      {
        key: 'TRANSCRIPTION_BASE_URL',
        label: 'Base URL',
        placeholder: 'https://api.groq.com/openai/v1',
        hint: 'Leave empty for Groq.',
      },
      { key: 'TRANSCRIPTION_MODEL', label: 'Model', placeholder: 'whisper-large-v3-turbo' },
    ],
  },
  {
    group: 'embeddings',
    title: 'AI memory: matching by meaning',
    icon: Brain,
    blurb:
      'Lets the AI connect messages that say the same thing in different words. Without it, AI memory matches keywords only. Any OpenAI-compatible embeddings service works.',
    fields: [
      { key: 'EMBEDDINGS_API_KEY', label: 'API key' },
      {
        key: 'EMBEDDINGS_BASE_URL',
        label: 'Base URL',
        placeholder: 'https://api.openai.com/v1',
        hint: 'Leave empty for OpenAI.',
      },
      { key: 'EMBEDDINGS_MODEL', label: 'Model', placeholder: 'text-embedding-3-small' },
      { key: 'EMBEDDINGS_DIMENSIONS', label: 'Dimensions', placeholder: '512', hint: 'Optional.' },
    ],
  },
];

export function IntegrationCards({
  settings,
  publicUrl,
  storageDisk,
}: {
  settings: StoredSettingsView;
  publicUrl: string;
  storageDisk: string | null;
}) {
  return (
    <>
      {SECTIONS.map((s) => (
        <SectionCard
          key={s.group}
          section={s}
          settings={settings}
          publicUrl={publicUrl}
          storageDisk={s.group === 'storage' ? storageDisk : null}
        />
      ))}
    </>
  );
}

function SectionCard({
  section,
  settings,
  publicUrl,
  storageDisk,
}: {
  section: Section;
  settings: StoredSettingsView;
  publicUrl: string;
  storageDisk: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const initial = Object.fromEntries(
    section.fields.map((f) => [
      f.key,
      settings[f.key].source === 'app' && !settings[f.key].secret
        ? (settings[f.key].value ?? '')
        : '',
    ]),
  ) as Record<StoredSettingKey, string>;
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<StoredSettingKey, string>>>({});

  const views = section.fields.map((f) => settings[f.key]);
  const allFromEnv = views.every((v) => v.source === 'environment');
  const anySaved = views.some((v) => v.source === 'app');
  const anyValue = views.some((v) => v.hasValue);
  const Icon = section.icon;

  function save(clear = false) {
    setErrors({});
    start(async () => {
      const payload: Partial<Record<StoredSettingKey, string | undefined>> = {};
      for (const f of section.fields) {
        if (settings[f.key].source === 'environment') continue;
        if (clear) payload[f.key] = '';
        else if (settings[f.key].secret && values[f.key] === '') payload[f.key] = undefined;
        else payload[f.key] = values[f.key];
      }
      const res = await saveIntegrationSettings({ group: section.group, values: payload });
      if (!res.ok) {
        setErrors(res.fields ?? {});
        toast.error(res.error);
        return;
      }
      if (res.warning) toast.warning(res.warning);
      else
        toast.success(
          clear ? `${section.title} turned off` : `${section.title} saved. No redeploy needed.`,
        );
      // Secrets are never sent back, so clear what was typed.
      setValues((v) => {
        const next = { ...v };
        for (const f of section.fields) if (settings[f.key].secret) next[f.key] = '';
        return next;
      });
      router.refresh();
    });
  }

  function test() {
    start(async () => {
      const res = await testFileStorage();
      if (res.ok) toast.success('Saved, read back and deleted a test file. Storage works.');
      else toast.error(res.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="h-4 w-4" />
          {section.title}
          <span
            className={
              anyValue
                ? 'bg-success-muted text-success ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium'
                : 'bg-muted text-muted-foreground ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium'
            }
          >
            {anyValue ? 'On' : 'Off'}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground text-[12.5px] leading-relaxed">{section.blurb}</p>
        {storageDisk && (
          <div className="bg-surface-sunken rounded-lg border px-3 py-2.5 text-[12.5px]">
            Files are kept on this computer&apos;s disk at{' '}
            <span className="break-all font-mono">{storageDisk}</span>. A bucket saved below takes
            over for new files, and files already on this disk stop showing, so only add one if
            you&apos;re moving Comms off this machine.
          </div>
        )}
        {section.howTo && (
          <p className="text-muted-foreground text-[12px] leading-relaxed">
            {section.howTo(publicUrl)}
          </p>
        )}
        {allFromEnv ? (
          <p className="bg-surface-sunken rounded-lg border px-3 py-2.5 text-[12.5px]">
            Set by the deployment&apos;s environment variables, which always win. Remove them there
            to manage this here.
          </p>
        ) : (
          <>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {section.fields.map((f) => {
                const view = settings[f.key];
                const locked = view.source === 'environment';
                const id = `setting-${f.key}`;
                return (
                  <div key={f.key} className="space-y-1.5">
                    <Label htmlFor={id} className="text-[12px]">
                      {f.label}
                    </Label>
                    <Input
                      id={id}
                      type={view.secret ? 'password' : 'text'}
                      value={locked ? (view.secret ? '' : (view.value ?? '')) : values[f.key]}
                      onChange={(e) => {
                        setValues((v) => ({ ...v, [f.key]: e.target.value }));
                        if (errors[f.key]) setErrors(({ [f.key]: _, ...rest }) => rest);
                      }}
                      placeholder={
                        locked
                          ? 'Set in the environment'
                          : view.secret && view.hasValue
                            ? '•••••••• saved (leave empty to keep)'
                            : f.placeholder
                      }
                      disabled={locked || pending}
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={errors[f.key] ? true : undefined}
                    />
                    {errors[f.key] ? (
                      <p className="text-destructive text-[12px]">{errors[f.key]}</p>
                    ) : f.hint ? (
                      <p className="text-muted-foreground text-[11.5px]">{f.hint}</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => save(false)} disabled={pending}>
                Save
              </Button>
              {section.group === 'storage' && anyValue && (
                <Button size="sm" variant="outline" onClick={test} disabled={pending}>
                  Test storage
                </Button>
              )}
              {anySaved && (
                <Button size="sm" variant="ghost" onClick={() => save(true)} disabled={pending}>
                  Turn off
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
