'use client';

import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, ExternalLink, RefreshCw, UserPlus } from 'lucide-react';
import type { Card, Tone } from '@comms/plugin-sdk';
import { getContactApps, pushContactToCrm, type ContactAppsData } from '@/server/actions/apps';
import { AppIcon } from '@/components/settings/admin/apps-tab';
import { cn } from '@/lib/utils';

/**
 * What the team's apps know about this person: Shopify orders, Stripe
 * subscriptions, the CRM record. Renders nothing at all unless a lookup app
 * is installed, so the sidebar is unchanged for everyone who doesn't use one.
 */

const TONE: Record<Tone, string> = {
  neutral: 'bg-secondary text-muted-foreground',
  success: 'bg-success-muted text-success',
  warning: 'bg-warning-muted text-warning',
  danger: 'bg-destructive-muted text-destructive',
  info: 'bg-brand-muted text-brand',
};

function Pill({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  return (
    <span className={cn('rounded px-1.5 py-px text-[10.5px] font-medium', TONE[tone])}>
      {label}
    </span>
  );
}

function MaybeLink({
  href,
  children,
  className,
}: {
  href?: string;
  children: React.ReactNode;
  className?: string;
}) {
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn('hover:underline', className)}>
      {children}
    </a>
  );
}

export function AppCard({ card }: { card: Card }) {
  return (
    <div className="space-y-1.5 rounded-lg border px-2.5 py-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <MaybeLink href={card.url} className="block truncate text-[12.5px] font-medium">
            {card.title}
          </MaybeLink>
          {card.subtitle && (
            <p className="text-muted-foreground truncate text-[11.5px]">{card.subtitle}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {card.badge && <Pill label={card.badge.label} tone={card.badge.tone} />}
          {card.url && (
            <a
              href={card.url}
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground hover:text-foreground"
              aria-label="Open"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>
      {card.fields?.length ? (
        <dl className="space-y-0.5 text-[11.5px]">
          {card.fields.map((f, i) => (
            <div key={i} className="flex justify-between gap-2">
              <dt className="text-muted-foreground shrink-0">{f.label}</dt>
              <dd className="min-w-0 truncate text-right">
                <MaybeLink href={f.href}>{f.value}</MaybeLink>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {card.items?.length ? (
        <div className="space-y-1 pt-0.5">
          {card.itemsTitle && (
            <p className="text-muted-foreground text-[10.5px] font-medium uppercase tracking-wide">
              {card.itemsTitle}
            </p>
          )}
          {card.items.map((it, i) => (
            <div key={i} className="flex items-start justify-between gap-2 text-[11.5px]">
              <div className="min-w-0">
                <MaybeLink href={it.href} className="block truncate font-medium">
                  {it.title}
                </MaybeLink>
                {it.subtitle && <p className="text-muted-foreground truncate">{it.subtitle}</p>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                {it.meta && <span className="tabular-nums">{it.meta}</span>}
                {it.badge && <Pill label={it.badge.label} tone={it.badge.tone} />}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function AppsPanel({
  contactId,
  conversationId,
  renderSection,
}: {
  contactId: string;
  conversationId: string;
  /** Wraps the panel in the sidebar's own section chrome, only when there is something to show. */
  renderSection: (children: React.ReactNode) => React.ReactNode;
}) {
  const [data, setData] = useState<ContactAppsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, start] = useTransition();

  async function load(fresh = false) {
    setLoading(true);
    try {
      setData(await getContactApps(contactId, { fresh, conversationId }));
    } catch {
      setData({ lookups: [], links: [] });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setData(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);

  if (!data || data.lookups.length === 0) return null;

  const found = data.lookups.filter((l) => l.cards.length > 0);
  const missing = data.lookups.filter((l) => l.ok && l.cards.length === 0);
  const failed = data.lookups.filter((l) => !l.ok);

  return renderSection(
    <div className="space-y-3">
      {found.map((l) => (
        <div key={l.installationId} className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <AppIcon name={l.name} domain={l.domain} iconUrl={l.iconUrl} size="sm" />
            <span className="text-[12px] font-medium">{l.name}</span>
          </div>
          {l.cards.map((c, i) => (
            <AppCard key={i} card={c} />
          ))}
        </div>
      ))}
      {missing.length > 0 && (
        <p className="text-muted-foreground text-[11.5px]">
          Not found in {missing.map((l) => l.name).join(', ')}.
        </p>
      )}
      {failed.map((l) => (
        <p
          key={l.installationId}
          className="text-muted-foreground flex items-start gap-1 text-[11.5px]"
          title={l.error}
        >
          <AlertTriangle className="text-warning mt-0.5 h-3 w-3 shrink-0" />
          {l.name} couldn&apos;t be reached.
        </p>
      ))}
      <div className="flex items-center gap-3 pt-0.5">
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={loading}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[11.5px]"
        >
          <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} /> Refresh
        </button>
        {missing.some((l) =>
          ['hubspot', 'salesforce', 'pipedrive', 'attio'].includes(l.pluginId),
        ) && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await pushContactToCrm(contactId);
                if (!r.ok) return void toast.error(r.error);
                const bad = r.results.filter((x) => !x.ok);
                if (bad.length) toast.error(bad.map((b) => `${b.pluginId}: ${b.error}`).join('\n'));
                else toast.success('Added to your CRM.');
                await load(true);
              })
            }
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[11.5px]"
          >
            <UserPlus className="h-3 w-3" /> Add to CRM
          </button>
        )}
      </div>
    </div>,
  );
}
