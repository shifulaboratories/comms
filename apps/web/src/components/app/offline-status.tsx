'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { CloudOff, RefreshCw } from 'lucide-react';
import { useOfflineQueue, watchConnection } from '@/lib/offline-queue';

/**
 * The connection, as far as the person needs to know about it: a small pill
 * while offline or while changes made offline are waiting to sync.
 *
 * It also keeps the router from tearing down the page while offline. A
 * refresh whose request fails makes Next fall back to a full browser
 * navigation, which offline means the browser's own error page in place of
 * an inbox that was working fine from its local copy. The refreshes that
 * matter happen anyway on reconnect, from the catch-up.
 */
export function OfflineStatus() {
  const router = useRouter();
  const { online, waiting } = useOfflineQueue();

  useEffect(() => watchConnection(), []);

  useEffect(() => {
    const r = router as { refresh: () => void; __offlineGuard?: boolean };
    if (r.__offlineGuard) return;
    const refresh = r.refresh.bind(r);
    r.refresh = () => {
      if (navigator.onLine === false) return;
      refresh();
    };
    r.__offlineGuard = true;
  }, [router]);

  if (online && waiting === 0) return null;
  return (
    <div
      role="status"
      className="bg-foreground text-background pointer-events-none fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium shadow-lg"
    >
      {online ? (
        <>
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          Syncing {waiting} {waiting === 1 ? 'change' : 'changes'}
        </>
      ) : (
        <>
          <CloudOff className="h-3.5 w-3.5" />
          Offline
          {waiting > 0 && (
            <span className="opacity-70">
              · {waiting} {waiting === 1 ? 'change' : 'changes'} will sync
            </span>
          )}
        </>
      )}
    </div>
  );
}
