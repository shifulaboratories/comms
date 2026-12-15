'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { SLA_PRIORITIES, type SlaPriority, type SlaSettings } from '@comms/core/sla-policy';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { updateSlaSettings } from '@/server/actions/admin';

const PRIORITY_LABEL: Record<SlaPriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};

const str = (n: number | undefined) => n?.toString() ?? '';
const num = (s: string) => (s.trim() ? Number(s) : undefined);

export function SlaForm({ sla, policies = false }: { sla: SlaSettings; policies?: boolean }) {
  const [first, setFirst] = useState(str(sla.firstResponseMinutes));
  const [next, setNext] = useState(str(sla.nextResponseMinutes));
  const [byPriority, setByPriority] = useState(
    () =>
      Object.fromEntries(
        SLA_PRIORITIES.map((p) => [
          p,
          {
            first: str(sla.byPriority?.[p]?.firstResponseMinutes),
            next: str(sla.byPriority?.[p]?.nextResponseMinutes),
          },
        ]),
      ) as Record<SlaPriority, { first: string; next: string }>,
  );
  const [businessHoursOnly, setBusinessHoursOnly] = useState(Boolean(sla.businessHoursOnly));
  const [warn, setWarn] = useState(str(sla.warnBeforeMinutes));
  const [pending, start] = useTransition();

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await updateSlaSettings({
            firstResponseMinutes: num(first),
            nextResponseMinutes: num(next),
            // Kept as saved while policies are off, so switching the feature
            // back on brings the old policy back.
            byPriority: policies
              ? Object.fromEntries(
                  SLA_PRIORITIES.map((p) => [
                    p,
                    {
                      firstResponseMinutes: num(byPriority[p].first),
                      nextResponseMinutes: num(byPriority[p].next),
                    },
                  ]),
                )
              : sla.byPriority,
            businessHoursOnly: policies ? businessHoursOnly : sla.businessHoursOnly,
            warnBeforeMinutes: policies ? num(warn) : sla.warnBeforeMinutes,
          });
          if (res.ok) toast.success('Saved');
          else toast.error(res.error);
        });
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor="first">First response (minutes)</Label>
          <Input
            id="first"
            type="number"
            min={0}
            value={first}
            onChange={(e) => setFirst(e.target.value)}
            placeholder="e.g. 30"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="next">Response time (minutes)</Label>
          <Input
            id="next"
            type="number"
            min={0}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            placeholder="e.g. 60"
          />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        Leave blank to disable. Conversations that go unanswered past the response time are flagged
        as breached and the assignee is notified.
      </p>

      {policies && (
        <div className="space-y-4 border-t pt-4">
          <div>
            <p className="text-sm font-medium">Targets by priority</p>
            <p className="text-muted-foreground text-xs">
              Blank uses the targets above. The clock starts at the first unanswered message and
              stops when someone replies.
            </p>
          </div>
          <div className="grid grid-cols-[5rem_1fr_1fr] items-center gap-2">
            <span />
            <span className="text-muted-foreground text-xs">First response</span>
            <span className="text-muted-foreground text-xs">Response time</span>
            {SLA_PRIORITIES.map((p) => (
              <PriorityRow
                key={p}
                label={PRIORITY_LABEL[p]}
                value={byPriority[p]}
                onChange={(v) => setByPriority((s) => ({ ...s, [p]: v }))}
              />
            ))}
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <label htmlFor="sla-business-hours" className="text-sm font-medium">
                Only count business hours
              </label>
              <p className="text-muted-foreground text-xs">
                A message on Friday night isn&apos;t overdue by Saturday morning. Uses the workspace
                business hours.
              </p>
            </div>
            <Switch
              id="sla-business-hours"
              checked={businessHoursOnly}
              onCheckedChange={setBusinessHoursOnly}
            />
          </div>

          <div className="grid grid-cols-2 items-end gap-3">
            <div className="space-y-2">
              <Label htmlFor="sla-warn">Warn before due (minutes)</Label>
              <Input
                id="sla-warn"
                type="number"
                min={0}
                value={warn}
                onChange={(e) => setWarn(e.target.value)}
                placeholder="e.g. 15"
              />
            </div>
            <p className="text-muted-foreground pb-2 text-xs">
              The assignee gets one heads-up, and the due time turns amber.
            </p>
          </div>
        </div>
      )}

      <Button type="submit" disabled={pending}>
        {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Save SLA targets
      </Button>
    </form>
  );
}

function PriorityRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: { first: string; next: string };
  onChange: (v: { first: string; next: string }) => void;
}) {
  return (
    <>
      <span className="text-sm">{label}</span>
      <Input
        aria-label={`${label} first response (minutes)`}
        type="number"
        min={0}
        value={value.first}
        onChange={(e) => onChange({ ...value, first: e.target.value })}
        placeholder="default"
      />
      <Input
        aria-label={`${label} response time (minutes)`}
        type="number"
        min={0}
        value={value.next}
        onChange={(e) => onChange({ ...value, next: e.target.value })}
        placeholder="default"
      />
    </>
  );
}
