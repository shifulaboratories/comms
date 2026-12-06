'use client';

import { ACCESS_BLURB, ACCESS_LABEL, ACCESS_LEVELS, type Access } from '@/lib/access';
import { cn } from '@/lib/utils';

/** A compact picker for a connection's access level, used on token and app rows. */
export function AccessSelect({
  value,
  onChange,
  disabled,
  className,
  id,
}: {
  value: Access;
  onChange: (next: Access) => void;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      title={ACCESS_BLURB[value]}
      onChange={(e) => onChange(e.target.value as Access)}
      className={cn(
        'border-input bg-background h-8 rounded-md border px-2 text-[12.5px] disabled:opacity-60',
        value === 'full' ? '' : 'text-emerald-700 dark:text-emerald-400',
        className,
      )}
    >
      {ACCESS_LEVELS.map((a) => (
        <option key={a} value={a}>
          {ACCESS_LABEL[a]}
        </option>
      ))}
    </select>
  );
}
