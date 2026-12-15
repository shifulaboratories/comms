'use client';

import { useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, Pencil, Plus, Send, Trash2, X } from 'lucide-react';
import type { MacroActions } from '@comms/db';
import {
  TEMPLATE_VARIABLES,
  SAMPLE_TEMPLATE_CONTEXT,
  renderTemplate,
  unknownTemplateVariables,
} from '@comms/core/template';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { describeMacroActions } from '@/lib/macro-actions';
import { createMacro, deleteMacro, updateMacro } from '@/server/actions/admin';

export interface MacroRow {
  id: string;
  name: string;
  body: string;
  shortcut: string | null;
  actions: MacroActions;
  usageCount: number;
}

type Draft = { name: string; body: string; shortcut: string; actions: MacroActions };
const EMPTY: Draft = { name: '', body: '', shortcut: '', actions: {} };

const selectClass =
  'border-input bg-surface shadow-xs dark:bg-secondary/60 h-9 w-full rounded-lg border px-2.5 text-[13px]';

/**
 * Macros: a message with variables, plus optional actions. One macro can be
 * "reply, tag billing, close" — applied from the composer with `/` or from
 * the command palette.
 */
export function MacroManager({
  macros,
  tags,
  agents,
}: {
  macros: MacroRow[];
  tags: { id: string; name: string }[];
  agents: { id: string; name: string | null; email: string }[];
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Draft>(EMPTY);
  const [pending, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  const names = useMemo(
    () => ({
      agents: new Map(agents.map((a) => [a.id, a.name ?? a.email])),
      tags: new Map(tags.map((t) => [t.id, t.name])),
    }),
    [agents, tags],
  );

  const edit = (m: MacroRow) => {
    setEditingId(m.id);
    setForm({ name: m.name, body: m.body, shortcut: m.shortcut ?? '', actions: m.actions ?? {} });
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const reset = () => {
    setEditingId(null);
    setForm(EMPTY);
  };

  return (
    <div className="space-y-6">
      <form
        ref={formRef}
        className="space-y-4 rounded-lg border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.name.trim()) return;
          start(async () => {
            const res = editingId ? await updateMacro(editingId, form) : await createMacro(form);
            if (!res.ok) toast.error(res.error);
            else {
              toast.success(editingId ? 'Macro saved' : 'Macro added');
              reset();
              router.refresh();
            }
          });
        }}
      >
        {editingId && (
          <p className="text-muted-foreground flex items-center justify-between text-[12px]">
            Editing “{macros.find((m) => m.id === editingId)?.name}”
            <button
              type="button"
              onClick={reset}
              className="hover:text-foreground flex items-center gap-1"
            >
              <X className="h-3 w-3" /> Cancel
            </button>
          </p>
        )}
        <MacroEditor form={form} setForm={setForm} tags={tags} agents={agents} />
        <Button type="submit" disabled={pending}>
          {pending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : editingId ? (
            <Pencil className="mr-2 h-4 w-4" />
          ) : (
            <Plus className="mr-2 h-4 w-4" />
          )}
          {editingId ? 'Save macro' : 'Add macro'}
        </Button>
      </form>

      <div className="divide-y rounded-lg border">
        {macros.length === 0 && <p className="text-muted-foreground p-4 text-sm">No macros yet.</p>}
        {macros.map((m) => {
          const summary = describeMacroActions(m.actions, names);
          return (
            <div
              key={m.id}
              className={cn(
                'flex items-start justify-between gap-3 p-3',
                editingId === m.id && 'bg-accent/50',
              )}
            >
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {m.name}
                  {m.shortcut && (
                    <span className="bg-secondary text-muted-foreground rounded px-1.5 py-0.5 font-mono text-xs">
                      /{m.shortcut}
                    </span>
                  )}
                  {summary.map((s) => (
                    <span
                      key={s}
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10.5px]',
                        s === 'Sends'
                          ? 'bg-brand-muted text-brand'
                          : 'bg-secondary text-muted-foreground',
                      )}
                    >
                      {s}
                    </span>
                  ))}
                </p>
                <p className="text-muted-foreground line-clamp-2 text-xs">{m.body}</p>
                {m.usageCount > 0 && (
                  <p className="text-muted-foreground/70 text-[11px]">
                    Used {m.usageCount} {m.usageCount === 1 ? 'time' : 'times'}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  aria-label={`Edit ${m.name}`}
                  onClick={() => edit(m)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="text-destructive h-7 w-7"
                  aria-label={`Delete ${m.name}`}
                  onClick={() =>
                    start(async () => {
                      await deleteMacro(m.id);
                      if (editingId === m.id) reset();
                      router.refresh();
                    })
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MacroEditor({
  form,
  setForm,
  tags,
  agents,
}: {
  form: Draft;
  setForm: React.Dispatch<React.SetStateAction<Draft>>;
  tags: { id: string; name: string }[];
  agents: { id: string; name: string | null; email: string }[];
}) {
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const a = form.actions;
  const setActions = (patch: Partial<MacroActions>) =>
    setForm((f) => {
      const next = { ...f.actions, ...patch } as Record<string, unknown>;
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
      return { ...f, actions: next as MacroActions };
    });

  /** Insert at the caret, so variables land mid-sentence where they belong. */
  const insertToken = (token: string) => {
    const el = bodyRef.current;
    const startAt = el?.selectionStart ?? form.body.length;
    const endAt = el?.selectionEnd ?? form.body.length;
    const body = form.body.slice(0, startAt) + token + form.body.slice(endAt);
    setForm((f) => ({ ...f, body }));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(startAt + token.length, startAt + token.length);
    });
  };

  const unknown = unknownTemplateVariables(form.body);
  const preview = form.body.trim() ? renderTemplate(form.body, SAMPLE_TEMPLATE_CONTEXT) : '';

  const assignValue = a.assignToActor
    ? '__actor'
    : a.assignToUserId === null
      ? '__none'
      : (a.assignToUserId ?? '');

  const toggleTag = (key: 'addTagIds' | 'removeTagIds', id: string) => {
    const other = key === 'addTagIds' ? 'removeTagIds' : 'addTagIds';
    const cur = new Set(a[key] ?? []);
    if (cur.has(id)) cur.delete(id);
    else cur.add(id);
    setActions({
      [key]: cur.size ? [...cur] : undefined,
      [other]: (a[other] ?? []).filter((t) => t !== id).length
        ? (a[other] ?? []).filter((t) => t !== id)
        : undefined,
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor="m-name">Name</Label>
          <Input
            id="m-name"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="Refund approved"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="m-shortcut">Shortcut (optional)</Label>
          <div className="relative">
            <span className="text-muted-foreground pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm">
              /
            </span>
            <Input
              id="m-shortcut"
              className="pl-6 font-mono"
              value={form.shortcut.replace(/^\/+/, '')}
              onChange={(e) => setForm((f) => ({ ...f, shortcut: e.target.value }))}
              placeholder="refund"
            />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="m-body">Message</Label>
        <Textarea
          id="m-body"
          ref={bodyRef}
          value={form.body}
          onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
          placeholder="{{time.greeting}} {{contact.first_name}}, your refund is on its way. {{cursor}}"
          rows={4}
        />
        <div className="flex flex-wrap gap-1">
          {TEMPLATE_VARIABLES.map((v) => (
            <button
              key={v.token}
              type="button"
              title={v.token}
              onClick={() => insertToken(v.token)}
              className="bg-secondary text-muted-foreground hover:text-foreground hover:bg-accent rounded px-1.5 py-0.5 text-[11px] transition-colors"
            >
              {v.label}
            </button>
          ))}
        </div>
        {unknown.length > 0 && (
          <p className="flex items-center gap-1.5 text-[12px] text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            Unknown {unknown.length === 1 ? 'variable' : 'variables'}:{' '}
            {unknown.map((u) => `{{${u}}}`).join(', ')}. These will render as “there”.
          </p>
        )}
        {preview && (
          <div className="bg-surface-sunken rounded-lg border px-3 py-2">
            <p className="type-micro text-muted-foreground/70 pb-1">Preview, with sample contact</p>
            <p className="whitespace-pre-wrap text-[13px]">{preview}</p>
          </div>
        )}
      </div>

      <fieldset className="space-y-3 rounded-lg border border-dashed p-3">
        <legend className="text-muted-foreground px-1 text-[12px]">
          Also do this when the macro is applied
        </legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="m-status" className="text-[12px]">
              Status
            </Label>
            <select
              id="m-status"
              className={selectClass}
              value={a.setStatus ?? ''}
              onChange={(e) =>
                setActions({
                  setStatus: (e.target.value || undefined) as MacroActions['setStatus'],
                })
              }
            >
              <option value="">No change</option>
              <option value="open">Reopen</option>
              <option value="pending">Pending</option>
              <option value="closed">Close</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-priority" className="text-[12px]">
              Priority
            </Label>
            <select
              id="m-priority"
              className={selectClass}
              value={a.setPriority ?? ''}
              onChange={(e) =>
                setActions({
                  setPriority: (e.target.value || undefined) as MacroActions['setPriority'],
                })
              }
            >
              <option value="">No change</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-assign" className="text-[12px]">
              Assign
            </Label>
            <select
              id="m-assign"
              className={selectClass}
              value={assignValue}
              onChange={(e) => {
                const v = e.target.value;
                setActions({
                  assignToActor: v === '__actor' ? true : undefined,
                  assignToUserId: v === '__none' ? null : v && v !== '__actor' ? v : undefined,
                });
              }}
            >
              <option value="">No change</option>
              <option value="__actor">Whoever applies it</option>
              <option value="__none">Nobody (unassign)</option>
              {agents.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.name ?? ag.email}
                </option>
              ))}
            </select>
          </div>
        </div>

        {tags.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                ['addTagIds', 'Add tags'],
                ['removeTagIds', 'Remove tags'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <p className="text-[12px] font-medium">{label}</p>
                <div className="flex flex-wrap gap-1">
                  {tags.map((t) => {
                    const on = (a[key] ?? []).includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleTag(key, t.id)}
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[11.5px] transition-colors',
                          on
                            ? 'bg-foreground text-background border-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {key === 'addTagIds' ? '+' : '−'} {t.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <label className="flex items-start gap-3 pt-1">
          <Switch
            checked={Boolean(a.sendNow)}
            onCheckedChange={(v) => setActions({ sendNow: v ? true : undefined })}
            aria-label="Send immediately"
          />
          <span className="space-y-0.5">
            <span className="flex items-center gap-1.5 text-[13px] font-medium">
              <Send className="h-3.5 w-3.5" /> Send immediately
            </span>
            <span className="text-muted-foreground block text-[12px]">
              Sends the message as the reply the moment the macro is picked, then runs the actions
              above. Off: the message lands in the composer for a final edit.
            </span>
          </span>
        </label>
      </fieldset>
    </div>
  );
}
