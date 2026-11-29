'use client';

import { useState } from 'react';
import type { DayRow } from '@/server/reports';

/**
 * Stacked daily bars: AI-assisted replies on the baseline, the rest above.
 * Two series, so a legend; hover any day for its exact numbers.
 */
export function DailyChart({ days }: { days: DayRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.replies));
  const active = hover != null ? days[hover] : null;

  return (
    <div>
      <div className="text-muted-foreground mb-2 flex items-center gap-4 text-xs">
        <span className="flex items-center gap-1.5">
          <span className="bg-brand h-2.5 w-2.5 rounded-sm" /> AI-assisted
        </span>
        <span className="flex items-center gap-1.5">
          <span className="bg-muted-foreground/40 h-2.5 w-2.5 rounded-sm" /> Written by the team
        </span>
        <span className="text-foreground ml-auto tabular-nums">
          {active
            ? `${active.day}: ${active.replies} replies, ${active.aiAssisted} AI-assisted, ${active.inbound} in`
            : `Peak ${max} replies a day`}
        </span>
      </div>
      <div className="flex h-40 items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => {
          const human = d.replies - d.aiAssisted;
          return (
            <div
              key={d.day}
              className="flex h-full min-w-0 flex-1 flex-col justify-end"
              onMouseEnter={() => setHover(i)}
              title={`${d.day}: ${d.replies} replies (${d.aiAssisted} AI-assisted), ${d.inbound} messages in`}
            >
              {human > 0 && (
                <div
                  className="bg-muted-foreground/40 w-full rounded-t-[4px]"
                  style={{ height: `${(human / max) * 100}%`, marginBottom: d.aiAssisted ? 2 : 0 }}
                />
              )}
              {d.aiAssisted > 0 && (
                <div
                  className={`bg-brand w-full ${human > 0 ? '' : 'rounded-t-[4px]'}`}
                  style={{ height: `${(d.aiAssisted / max) * 100}%` }}
                />
              )}
              {hover === i && <div className="bg-foreground mt-0.5 h-0.5 w-full" />}
            </div>
          );
        })}
      </div>
      <div className="text-muted-foreground mt-1 flex justify-between text-[11px]">
        <span>{days[0]?.day}</span>
        <span>{days[days.length - 1]?.day}</span>
      </div>
    </div>
  );
}
