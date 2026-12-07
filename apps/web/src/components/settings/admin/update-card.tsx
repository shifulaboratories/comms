'use client';

import { useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import type { VersionInfo } from '@/server/system';
import { updateSteps } from '@/lib/update-steps';

/**
 * "vX is available": how to update this particular install, and what changed
 * in every release since the one running, so skipping five versions still
 * shows all five sets of notes.
 */
export function UpdateCard({ version }: { version: VersionInfo }) {
  const how = updateSteps(version.install);
  const [open, setOpen] = useState(version.newer.length <= 2);

  return (
    <div className="border-brand/30 bg-brand-muted/40 space-y-3 rounded-lg border p-3">
      <div>
        <p className="text-sm font-medium">
          Update to {version.latest} ({how.title})
        </p>
        <ol className="text-muted-foreground mt-1 list-decimal space-y-0.5 pl-4 text-[12.5px]">
          {how.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        {how.command && (
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(how.command!);
              toast.success('Copied');
            }}
            className="bg-secondary mt-1.5 flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-[12px]"
          >
            <span className="flex-1 truncate">{how.command}</span>
            <Copy className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
          </button>
        )}
        {how.automatic && (
          <p className="text-muted-foreground mt-1.5 text-[12px]">{how.automatic}</p>
        )}
        <p className="text-muted-foreground mt-1.5 text-[12px]">
          The database upgrades itself on start, however many versions you skip. If an upgrade fails
          it is rolled back and the old version keeps working.
        </p>
      </div>

      {version.newer.length > 0 && (
        <div className="border-t pt-2.5">
          <button
            type="button"
            className="text-[12.5px] font-medium hover:underline"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Hide' : 'Show'} what’s new since v{version.current} ({version.newer.length}{' '}
            release{version.newer.length === 1 ? '' : 's'})
          </button>
          {open && (
            <div className="mt-2 max-h-96 space-y-3 overflow-y-auto pr-1">
              {version.newer.map((r) => (
                <div key={r.tag}>
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[12.5px] font-semibold hover:underline"
                  >
                    {r.name || r.tag}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  {r.publishedAt && (
                    <span className="text-muted-foreground ml-2 text-[11.5px]">
                      {new Date(r.publishedAt).toLocaleDateString()}
                    </span>
                  )}
                  <ReleaseBody body={r.body} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Release notes are Markdown; headings and bullets are all that matter here. */
function ReleaseBody({ body }: { body: string }) {
  const lines = body.replace(/\r/g, '').split('\n');
  return (
    <div className="text-muted-foreground mt-1 space-y-0.5 text-[12px] leading-relaxed">
      {lines.map((line, i) => {
        const t = line.trim();
        if (!t) return null;
        const heading = /^#{1,6}\s+(.*)$/.exec(t);
        if (heading) {
          return (
            <p key={i} className="text-foreground pt-1 font-medium">
              {strip(heading[1]!)}
            </p>
          );
        }
        const bullet = /^[-*]\s+(.*)$/.exec(t);
        if (bullet) {
          return (
            <p key={i} className="pl-3 -indent-2">
              • {strip(bullet[1]!)}
            </p>
          );
        }
        return <p key={i}>{strip(t)}</p>;
      })}
    </div>
  );
}

const strip = (s: string) =>
  s
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
