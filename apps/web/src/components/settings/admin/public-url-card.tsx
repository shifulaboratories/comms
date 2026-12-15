'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Globe } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { savePublicUrl } from '@/server/actions/system';

export interface PublicUrlInfo {
  url: string;
  source: 'environment' | 'admin' | 'detected' | 'default';
  /** The address this page was opened on, when it could be read. */
  detected: string | null;
  /** Which environment setting names the URL, when one does. */
  envVar: 'APP_URL' | 'Railway' | null;
  /** WEBHOOK_BASE_URL, when the deployment sends BlueBubbles somewhere else. */
  webhookOverride: string | null;
}

/**
 * "Public address" — what used to be APP_URL. Editable here unless the
 * deployment pins it, in which case we say where it comes from instead of
 * showing a field that can't change anything.
 */
export function PublicUrlCard({ info }: { info: PublicUrlInfo }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState(info.source === 'admin' ? info.url : '');
  const [error, setError] = useState<string | null>(null);
  const locked = info.source === 'environment';
  const suggestion = info.detected && info.detected !== info.url ? info.detected : null;

  function save(url: string) {
    setError(null);
    start(async () => {
      const res = await savePublicUrl({ url });
      if (res.ok) {
        toast.success(
          url ? 'Address saved. BlueBubbles is being pointed at it.' : 'Back to automatic',
        );
        router.refresh();
      } else setError(res.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Globe className="h-4 w-4" />
          Public address
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground text-[12.5px] leading-relaxed">
          The address teammates open Comms at. Invite links, sign-in emails, AI assistant
          connections and BlueBubbles all use it.
        </p>
        <div className="bg-surface-sunken rounded-lg border px-3 py-2.5 text-[12.5px]">
          <div className="break-all font-mono">{info.url}</div>
          <div className="text-muted-foreground mt-1">
            {info.source === 'environment'
              ? info.envVar === 'Railway'
                ? 'Set by Railway. Add a custom domain in Railway to change it.'
                : 'Set by APP_URL in the environment, which always wins.'
              : info.source === 'admin'
                ? 'Saved here by an admin.'
                : info.source === 'detected'
                  ? 'Picked up automatically from the address you opened Comms at.'
                  : 'Not known yet. Open Comms at its real address once, or enter it below.'}
          </div>
          {info.webhookOverride && (
            <div className="text-muted-foreground mt-1">
              BlueBubbles uses <span className="font-mono">{info.webhookOverride}</span> instead, so
              messages never leave this machine.
            </div>
          )}
        </div>

        {!locked && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="public-url" className="text-[12px]">
                Address
              </Label>
              <Input
                id="public-url"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setError(null);
                }}
                placeholder={info.detected ?? 'https://inbox.yourbusiness.com'}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'public-url-error' : undefined}
                autoComplete="off"
                spellCheck={false}
              />
              {error && (
                <p id="public-url-error" className="text-destructive text-[12px]">
                  {error}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => save(value)} disabled={pending || !value.trim()}>
                Save address
              </Button>
              {suggestion && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => save(suggestion)}
                  disabled={pending}
                >
                  Use {suggestion}
                </Button>
              )}
              {info.source === 'admin' && (
                <Button size="sm" variant="ghost" onClick={() => save('')} disabled={pending}>
                  Go back to automatic
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
