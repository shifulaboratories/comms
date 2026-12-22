'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CornerDownLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  computeSlots,
  formatSlotLabel,
  formatSlotsAsText,
  type AvailabilitySlot,
  type BusinessHours,
} from '@/lib/availability';
import { getBusyTimes } from '@/server/actions/apps';
import { cn } from '@/lib/utils';

/**
 * Offer meeting times without leaving the thread.
 *
 * Slots come from the workspace business hours — the times someone will
 * actually be around to honor, minus whatever a connected calendar says is
 * taken — and land in the composer as plain text,
 * because the person on the other end has a Messages app, not a booking page.
 */
export function OfferTimes({
  hours,
  onInsert,
}: {
  hours: BusinessHours;
  onInsert: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [duration, setDuration] = useState(30);
  const [picked, setPicked] = useState<AvailabilitySlot[]>([]);

  // Null while the calendar is being checked: offering a time and then taking
  // it back is worse than half a second of waiting.
  const [calendar, setCalendar] = useState<Awaited<ReturnType<typeof getBusyTimes>> | null>(null);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    setCalendar(null);
    const now = Date.now();
    getBusyTimes(new Date(now).toISOString(), new Date(now + 9 * 24 * 3600_000).toISOString())
      .catch(() => ({ connected: false, busy: [], error: 'Your calendar could not be checked.' }))
      .then((c) => {
        if (!stale) setCalendar(c);
      });
    return () => {
      stale = true;
    };
  }, [open]);

  const slots = useMemo(
    () =>
      open && calendar
        ? computeSlots(hours, { durationMinutes: duration, busy: calendar.busy })
        : [],
    [open, hours, duration, calendar],
  );

  const byDay = useMemo(() => {
    const groups = new Map<string, AvailabilitySlot[]>();
    for (const s of slots) {
      const key = s.start.toDateString();
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    return Array.from(groups.entries());
  }, [slots]);

  function toggle(slot: AvailabilitySlot) {
    setPicked((prev) =>
      prev.some((p) => p.start.getTime() === slot.start.getTime())
        ? prev.filter((p) => p.start.getTime() !== slot.start.getTime())
        : [...prev, slot],
    );
  }

  function insert() {
    const text = formatSlotsAsText(picked);
    if (!text) return;
    onInsert(text);
    setOpen(false);
    setPicked([]);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setPicked([]);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="gap-1.5" title="Offer available times">
          <CalendarClock className="h-3.5 w-3.5" />
          Times
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-[12px] font-medium">Offer times</p>
          <div className="bg-secondary/70 flex items-center gap-0.5 rounded-lg p-0.5">
            {[15, 30, 60].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setDuration(d);
                  setPicked([]);
                }}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                  duration === d
                    ? 'bg-surface text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {d}m
              </button>
            ))}
          </div>
        </div>

        <div className="max-h-64 overflow-y-auto p-2">
          {calendar?.error && (
            <p className="text-warning px-1.5 pb-2 text-[11px] leading-snug">
              Showing business hours only. {calendar.error}
            </p>
          )}
          {!calendar ? (
            <p className="text-muted-foreground px-2 py-6 text-center text-[12px]">
              Checking the calendar…
            </p>
          ) : byDay.length === 0 ? (
            <p className="text-muted-foreground px-2 py-6 text-center text-[12px]">
              No open slots inside your business hours. Adjust them in Settings → Workspace.
            </p>
          ) : (
            byDay.map(([day, daySlots]) => (
              <div key={day} className="mb-2">
                <p className="type-micro text-muted-foreground px-1.5 pb-1">
                  {daySlots[0]!.start.toLocaleDateString(undefined, {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                  })}
                </p>
                <div className="flex flex-wrap gap-1">
                  {daySlots.map((s) => {
                    const active = picked.some((p) => p.start.getTime() === s.start.getTime());
                    return (
                      <button
                        key={s.start.toISOString()}
                        type="button"
                        onClick={() => toggle(s)}
                        className={cn(
                          'tabular rounded-md border px-2 py-1 text-[11.5px] font-medium transition-all duration-150 active:scale-95',
                          active
                            ? 'border-brand bg-brand-muted text-brand'
                            : 'text-muted-foreground hover:border-border-strong hover:bg-accent',
                        )}
                      >
                        {s.start.toLocaleTimeString(undefined, {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t px-3 py-2">
          <span className="text-muted-foreground text-[10.5px]">
            {picked.length === 0
              ? 'Pick one or more slots'
              : picked.length === 1
                ? formatSlotLabel(picked[0]!)
                : `${picked.length} slots picked`}
          </span>
          <Button size="xs" onClick={insert} disabled={picked.length === 0} className="gap-1">
            Insert
            <CornerDownLeft className="h-3 w-3" />
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
