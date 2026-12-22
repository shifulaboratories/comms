'use client';

import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, Blocks, Loader2 } from 'lucide-react';
import type { ActionPlacement, Card, SettingField } from '@comms/plugin-sdk';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AppIcon } from '@/components/settings/admin/apps-tab';
import { AppCard } from '@/components/inbox/apps-panel';
import { listAppActions, runAppAction, type AppActionView } from '@/server/actions/app-actions';
import { cn } from '@/lib/utils';

/**
 * Buttons from installed apps ("Send payment link", "Create deal"). Renders
 * nothing unless an enabled app declares actions for this placement.
 *
 * Composer actions hand their text to `onInsert` so a person reads it before
 * it goes to the customer; nothing is sent on the app's behalf.
 */

const cache = new Map<ActionPlacement, { at: number; actions: AppActionView[] }>();
const CACHE_MS = 60_000;

function useAppActions(placement: ActionPlacement): AppActionView[] {
  const hit = cache.get(placement);
  const [actions, setActions] = useState<AppActionView[]>(hit?.actions ?? []);
  useEffect(() => {
    const cur = cache.get(placement);
    if (cur && Date.now() - cur.at < CACHE_MS) {
      setActions(cur.actions);
      return;
    }
    let alive = true;
    listAppActions(placement)
      .then((a) => {
        cache.set(placement, { at: Date.now(), actions: a });
        if (alive) setActions(a);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [placement]);
  return actions;
}

function key(a: AppActionView) {
  return `${a.installationId}:${a.action.id}`;
}

function InputField({
  field,
  value,
  onChange,
}: {
  field: SettingField;
  value: string;
  onChange: (v: string) => void;
}) {
  const id = `app-action-${field.key}`;
  return (
    <label htmlFor={id} className="block space-y-1">
      <span className="text-[11.5px] font-medium">
        {field.label}
        {field.required && <span className="text-muted-foreground"> *</span>}
      </span>
      {field.type === 'select' ? (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="border-input bg-background h-8 w-full rounded-md border px-2 text-[12.5px]"
        >
          <option value="">Choose…</option>
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : field.type === 'boolean' ? (
        <input
          id={id}
          type="checkbox"
          checked={value === 'true'}
          onChange={(e) => onChange(String(e.target.checked))}
          className="ml-1"
        />
      ) : (
        <Input
          id={id}
          type={field.type === 'number' ? 'number' : field.type === 'url' ? 'url' : 'text'}
          value={value}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 text-[12.5px]"
        />
      )}
      {field.help && <span className="text-muted-foreground block text-[11px]">{field.help}</span>}
    </label>
  );
}

/** The form + result for one action; shared by the composer popover and the sidebar. */
function ActionRunner({
  item,
  conversationId,
  onInsert,
  onBack,
  onDone,
}: {
  item: AppActionView;
  conversationId: string;
  onInsert?: (text: string) => void;
  onBack?: () => void;
  onDone?: () => void;
}) {
  const inputs = item.action.inputs ?? [];
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      inputs.map((f) => [f.key, f.default === undefined ? '' : String(f.default)]),
    ),
  );
  const [cards, setCards] = useState<Card[]>([]);
  const [pending, start] = useTransition();

  function run() {
    start(async () => {
      const r = await runAppAction({
        installationId: item.installationId,
        actionId: item.action.id,
        conversationId,
        values,
      }).catch((err: unknown) => ({ ok: false as const, error: String(err) }));
      if (!r.ok) return void toast.error(r.error);
      const { result } = r;
      if (result.insertText) {
        if (onInsert) onInsert(result.insertText);
        else {
          await navigator.clipboard?.writeText(result.insertText).catch(() => {});
          toast.message('Copied to the clipboard', {
            description: result.insertText.slice(0, 140),
          });
        }
      }
      if (result.toast) toast.success(result.toast);
      else if (r.noteAdded) toast.success(`${item.appName}: added a note to the thread.`);
      else if (!result.insertText && !result.cards?.length)
        toast.success(`${item.action.label}: done.`);
      if (result.cards?.length) setCards(result.cards);
      else onDone?.();
    });
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
        )}
        <AppIcon name={item.appName} domain={item.domain} iconUrl={item.iconUrl} size="sm" />
        <p className="text-[12.5px] font-medium">{item.action.label}</p>
      </div>
      {item.action.description && (
        <p className="text-muted-foreground text-[11.5px]">{item.action.description}</p>
      )}
      {inputs.map((f) => (
        <InputField
          key={f.key}
          field={f}
          value={values[f.key] ?? ''}
          onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))}
        />
      ))}
      {cards.length > 0 && (
        <div className="space-y-1.5">
          {cards.map((c, i) => (
            <AppCard key={i} card={c} />
          ))}
        </div>
      )}
      <Button size="xs" onClick={run} disabled={pending} className="w-full gap-1.5">
        {pending && <Loader2 className="h-3 w-3 animate-spin" />}
        {cards.length ? 'Run again' : 'Run'}
      </Button>
    </div>
  );
}

/** "Apps" button in the composer toolbar. */
export function ComposerAppActions({
  conversationId,
  onInsert,
}: {
  conversationId: string;
  onInsert: (text: string) => void;
}) {
  const actions = useAppActions('composer');
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<AppActionView | null>(null);
  if (actions.length === 0) return null;

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setPicked(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="gap-1.5" title="Actions from your apps">
          <Blocks className="h-3.5 w-3.5" />
          Apps
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3">
        {picked ? (
          <ActionRunner
            item={picked}
            conversationId={conversationId}
            onBack={() => setPicked(null)}
            onInsert={(text) => {
              onInsert(text);
              setOpen(false);
              setPicked(null);
            }}
            onDone={() => {
              setOpen(false);
              setPicked(null);
            }}
          />
        ) : (
          <ActionList actions={actions} onPick={setPicked} />
        )}
      </PopoverContent>
    </Popover>
  );
}

function ActionList({
  actions,
  onPick,
}: {
  actions: AppActionView[];
  onPick: (a: AppActionView) => void;
}) {
  return (
    <ul className="space-y-0.5">
      {actions.map((a) => (
        <li key={key(a)}>
          <button
            type="button"
            onClick={() => onPick(a)}
            title={a.action.description}
            className={cn(
              'hover:bg-secondary flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px]',
            )}
          >
            <AppIcon name={a.appName} domain={a.domain} iconUrl={a.iconUrl} size="sm" />
            <span className="min-w-0 flex-1 truncate">{a.action.label}</span>
            <span className="text-muted-foreground shrink-0 text-[11px]">{a.appName}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Conversation actions for the sidebar; renders nothing when there are none. */
export function ConversationAppActions({
  conversationId,
  renderSection,
}: {
  conversationId: string;
  renderSection: (children: React.ReactNode) => React.ReactNode;
}) {
  const actions = useAppActions('conversation');
  const [picked, setPicked] = useState<AppActionView | null>(null);
  if (actions.length === 0) return null;
  return renderSection(
    picked ? (
      <ActionRunner
        item={picked}
        conversationId={conversationId}
        onBack={() => setPicked(null)}
        onDone={() => setPicked(null)}
      />
    ) : (
      <ActionList actions={actions} onPick={setPicked} />
    ),
  );
}
