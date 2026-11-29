'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Bot, FlaskConical, Plus, Trash2 } from 'lucide-react';
import type { AutopilotConfig, AutopilotMode, AutopilotTopic } from '@comms/ai';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  saveAutopilotConfig,
  testAutopilot,
  type AutopilotTestResult,
} from '@/server/actions/autopilot';

const MODE_LABEL: Record<AutopilotMode, string> = {
  draft: 'Draft only',
  delay: 'Send after a delay',
  immediate: 'Send immediately',
};

const MODE_HINT: Record<AutopilotMode, string> = {
  draft: 'The answer waits in the composer. Press Tab to use it, then send.',
  delay:
    'The answer is scheduled. Anyone can cancel it, and it is dropped if a teammate or the customer writes first.',
  immediate: 'The answer goes out once the customer stops typing (about 30 seconds).',
};

/** One-click starting points. They do nothing until their notes are written. */
const STARTERS: { name: string; description: string }[] = [
  { name: 'Opening hours', description: 'When are you open, are you open today, holiday hours.' },
  { name: 'Location & parking', description: 'Where are you, address, directions, parking.' },
  { name: 'Pricing', description: 'How much does it cost, price list, general rates.' },
  { name: 'Booking', description: 'How to book, reschedule or cancel an appointment.' },
  { name: 'Shipping & returns', description: 'Delivery times, shipping costs, return policy.' },
];

function newId() {
  return `t_${Math.random().toString(36).slice(2, 10)}`;
}

function blankTopic(name = '', description = ''): AutopilotTopic {
  return {
    id: newId(),
    name,
    description,
    answer: '',
    mode: 'draft',
    delayMinutes: 5,
    enabled: true,
  };
}

export function AutopilotSettings({
  initial,
  aiConfigured,
}: {
  initial: AutopilotConfig;
  aiConfigured: boolean;
}) {
  const [config, setConfig] = useState<AutopilotConfig>(initial);
  const [dirty, setDirty] = useState(false);
  const [saving, startSave] = useTransition();
  const [testing, startTest] = useTransition();
  const [testMessage, setTestMessage] = useState('');
  const [testResult, setTestResult] = useState<AutopilotTestResult | null>(null);

  function runTest() {
    if (testing || !aiConfigured || !testMessage.trim()) return;
    startTest(async () => {
      setTestResult(await testAutopilot(config, testMessage));
    });
  }

  function patch(p: Partial<AutopilotConfig>) {
    setConfig((c) => ({ ...c, ...p }));
    setDirty(true);
  }
  function patchTopic(id: string, p: Partial<AutopilotTopic>) {
    setConfig((c) => ({ ...c, topics: c.topics.map((t) => (t.id === id ? { ...t, ...p } : t)) }));
    setDirty(true);
  }
  function save(next = config) {
    startSave(async () => {
      const res = await saveAutopilotConfig(next);
      if (res.ok) {
        setDirty(false);
        toast.success('Autopilot saved');
      } else toast.error(res.error);
    });
  }

  const existingNames = new Set(config.topics.map((t) => t.name.toLowerCase()));
  const starters = STARTERS.filter((s) => !existingNames.has(s.name.toLowerCase()));

  return (
    <div className="space-y-6">
      {!aiConfigured && (
        <div className="border-warning/30 bg-warning-muted rounded-lg border px-4 py-3 text-sm">
          Autopilot needs an AI provider. Connect one in Admin panel → AI, then come back here.
        </div>
      )}

      {/* Master switch */}
      <div className="flex items-start justify-between gap-4 rounded-lg border px-4 py-3">
        <div className="flex gap-3">
          <Bot className="text-muted-foreground mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="text-sm font-medium">Let the AI answer routine questions</p>
            <p className="text-muted-foreground text-sm">
              Off by default. When on, it only answers topics you switch on below, using only the
              notes you write. Everything else reaches your team exactly as before.
            </p>
          </div>
        </div>
        <Switch
          checked={config.enabled}
          disabled={saving || (!aiConfigured && !config.enabled)}
          onCheckedChange={(enabled) => {
            const next = { ...config, enabled };
            setConfig(next);
            save(next);
          }}
          aria-label="Autopilot"
        />
      </div>

      {/* Shared knowledge */}
      <div className="space-y-2">
        <Label htmlFor="ap-knowledge">Background every topic can use</Label>
        <Textarea
          id="ap-knowledge"
          rows={4}
          value={config.knowledge}
          onChange={(e) => patch({ knowledge: e.target.value })}
          placeholder="e.g. We are Bright Smile Dental, 120 Main St, Austin. Phone bookings: (512) 555-0100."
        />
        <p className="text-muted-foreground text-xs">
          Facts that are true for every answer. The AI never states anything that is not written
          here or in a topic.
        </p>
      </div>

      {/* Topics */}
      <div className="space-y-3">
        <div className="flex items-end justify-between gap-2">
          <div>
            <h3 className="text-[15px] font-semibold">Topics</h3>
            <p className="text-muted-foreground text-sm">
              Each topic has its own rule for what happens with the answer.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => patch({ topics: [...config.topics, blankTopic()] })}
          >
            <Plus className="mr-1 h-4 w-4" />
            Add topic
          </Button>
        </div>

        {config.topics.length === 0 && (
          <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-center text-sm">
            No topics yet. Start from one below or add your own.
          </p>
        )}

        {config.topics.map((t) => {
          const incomplete = !t.answer.trim();
          return (
            <div key={t.id} className="space-y-3 rounded-lg border p-4">
              <div className="flex items-center gap-3">
                <Switch
                  checked={t.enabled}
                  onCheckedChange={(enabled) => patchTopic(t.id, { enabled })}
                  aria-label={`Topic ${t.name || 'untitled'} on`}
                />
                <Input
                  value={t.name}
                  onChange={(e) => patchTopic(t.id, { name: e.target.value })}
                  placeholder="Topic name, e.g. Opening hours"
                  className="font-medium"
                />
                {incomplete && (
                  <Badge variant="soft-warning" size="sm" className="shrink-0">
                    needs notes
                  </Badge>
                )}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Delete topic"
                  onClick={() => patch({ topics: config.topics.filter((x) => x.id !== t.id) })}
                >
                  <Trash2 />
                </Button>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Which questions belong here</Label>
                <Input
                  value={t.description}
                  onChange={(e) => patchTopic(t.id, { description: e.target.value })}
                  placeholder="e.g. When are you open, are you open on Sunday, holiday hours"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">What the AI may say</Label>
                <Textarea
                  rows={3}
                  value={t.answer}
                  onChange={(e) => patchTopic(t.id, { answer: e.target.value })}
                  placeholder="e.g. Mon–Fri 9am–6pm, Sat 10am–2pm, closed Sundays and public holidays."
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-56">
                  <Select
                    value={t.mode}
                    onValueChange={(v) => patchTopic(t.id, { mode: v as AutopilotMode })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(MODE_LABEL) as AutopilotMode[]).map((m) => (
                        <SelectItem key={m} value={m}>
                          {MODE_LABEL[m]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {t.mode === 'delay' && (
                  <div className="flex items-center gap-2 text-sm">
                    <Input
                      type="number"
                      min={1}
                      max={1440}
                      value={t.delayMinutes}
                      onChange={(e) => patchTopic(t.id, { delayMinutes: Number(e.target.value) })}
                      className="w-20"
                      aria-label="Delay in minutes"
                    />
                    minutes
                  </div>
                )}
              </div>
              <p className="text-muted-foreground text-xs">{MODE_HINT[t.mode]}</p>
            </div>
          );
        })}

        {starters.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {starters.map((s) => (
              <Button
                key={s.name}
                variant="secondary"
                size="xs"
                onClick={() =>
                  patch({ topics: [...config.topics, blankTopic(s.name, s.description)] })
                }
              >
                <Plus className="mr-1" />
                {s.name}
              </Button>
            ))}
          </div>
        )}
      </div>

      {/* Guardrails */}
      <div className="space-y-3 border-t pt-5">
        <h3 className="text-[15px] font-semibold">Guardrails</h3>
        <p className="text-muted-foreground text-sm">
          Group chats, muted or closed conversations, machine senders and contacts who replied STOP
          are never answered.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-xs">When autopilot may answer</Label>
            <Select
              value={config.hours}
              onValueChange={(v) => patch({ hours: v as AutopilotConfig['hours'] })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="always">Any time</SelectItem>
                <SelectItem value="outside">Only outside business hours</SelectItem>
                <SelectItem value="inside">Only inside business hours</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Most answers per conversation per day</Label>
            <Input
              type="number"
              min={1}
              max={20}
              value={config.maxRepliesPerDay}
              onChange={(e) => patch({ maxRepliesPerDay: Number(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Turn unsure answers into drafts below</Label>
            <Select
              value={String(config.minConfidence)}
              onValueChange={(v) => patch({ minConfidence: Number(v) })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0.5">50% sure (sends more)</SelectItem>
                <SelectItem value="0.75">75% sure (recommended)</SelectItem>
                <SelectItem value="0.9">90% sure (sends less)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
            Only conversations nobody is assigned to
            <Switch
              checked={config.onlyUnassigned}
              onCheckedChange={(onlyUnassigned) => patch({ onlyUnassigned })}
            />
          </label>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={() => save()} disabled={saving || !dirty} loading={saving}>
          Save
        </Button>
        {dirty && <span className="text-muted-foreground text-xs">Unsaved changes</span>}
      </div>

      {/* Tester */}
      <div className="space-y-3 border-t pt-5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold">
          <FlaskConical className="h-4 w-4" />
          Try it
        </h3>
        <p className="text-muted-foreground text-sm">
          Type a message as a customer would. Nothing is sent; unsaved changes are included.
        </p>
        <div className="flex gap-2">
          <Input
            value={testMessage}
            onChange={(e) => setTestMessage(e.target.value)}
            placeholder="hey are you guys open sunday?"
            onKeyDown={(e) => {
              if (e.key === 'Enter') runTest();
            }}
          />
          <Button
            variant="outline"
            disabled={testing || !aiConfigured || !testMessage.trim()}
            loading={testing}
            onClick={runTest}
          >
            Test
          </Button>
        </div>
        {testResult && <TestResultView result={testResult} />}
      </div>
    </div>
  );
}

function TestResultView({ result }: { result: AutopilotTestResult }) {
  if (!result.ok) {
    return <p className="text-destructive text-sm">{result.error}</p>;
  }
  const verdict =
    result.outcome === 'none'
      ? 'Leaves it for your team'
      : result.outcome === 'draft'
        ? 'Writes a draft'
        : result.outcome === 'schedule'
          ? `Sends in ${result.delayMinutes} min unless someone steps in`
          : 'Sends right away';
  return (
    <div className="space-y-2 rounded-lg border p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={result.outcome === 'none' ? 'outline' : 'soft-brand'}>{verdict}</Badge>
        {result.topicName && <span className="text-muted-foreground">{result.topicName}</span>}
        <span className="text-muted-foreground ml-auto text-xs">
          {Math.round(result.confidence * 100)}% sure
        </span>
      </div>
      {result.outcome !== 'none' && result.reply && (
        <p className="bg-secondary whitespace-pre-wrap rounded-lg px-3 py-2">{result.reply}</p>
      )}
      {result.reason && <p className="text-muted-foreground text-xs">{result.reason}</p>}
    </div>
  );
}
