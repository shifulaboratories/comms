'use client';

import { useEffect } from 'react';
import { initLocalCache } from '@/lib/local-cache';
import { catchUp } from '@/lib/local-sync';
import { loadQueue } from '@/lib/offline-queue';

/**
 * Loads this browser's local copy for the signed-in user (or wipes it when
 * the workspace has it switched off), sends any changes a previous visit made
 * offline, then catches it up with the server.
 */
export function LocalSync({ userId, enabled }: { userId: string; enabled: boolean }) {
  useEffect(() => {
    let cancelled = false;
    void initLocalCache({ userId, enabled }).then(() => {
      if (cancelled) return;
      // Changes made offline last time go first, then the catch-up sees them.
      void loadQueue().then(() => catchUp({ checkGone: enabled }));
    });
    return () => {
      cancelled = true;
    };
  }, [userId, enabled]);
  return null;
}
