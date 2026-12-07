'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpCircle, X } from 'lucide-react';

/**
 * A quiet strip for admins when a newer Comms is out. Hidden per version once
 * dismissed, so it comes back for the next release rather than never.
 */
export function UpdateBanner({ latest, current }: { latest: string; current: string }) {
  const key = `comms:update-dismissed:${latest}`;
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    setHidden(localStorage.getItem(key) === '1');
  }, [key]);
  if (hidden) return null;
  return (
    <div className="bg-brand-muted text-brand flex shrink-0 items-center gap-2 px-3 py-1.5">
      <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
      <p className="min-w-0 flex-1 truncate text-[12.5px]">
        Comms {latest} is available (you have v{current}).{' '}
        <Link href="/settings/admin?tab=general" className="font-medium underline">
          See what’s new and how to update
        </Link>
      </p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => {
          localStorage.setItem(key, '1');
          setHidden(true);
        }}
        className="rounded p-0.5 hover:opacity-70"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
