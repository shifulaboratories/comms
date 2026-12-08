'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { compareVersions } from '@comms/db/version';

const DOWNLOAD = 'https://github.com/shifulaboratories/comms/releases/latest';

/** What Comms Desktop's preload offers. `version` and `update` arrived after 0.1.0. */
interface DesktopBridge {
  version?: string;
  update?: () => void;
}

/**
 * Inside Comms Desktop, compare the app with what this server supports. The
 * server serves this page, so even a team app from before this check existed
 * gets told to update when the server moves on: it reports no version, which
 * means 0.1.0.
 */
export function DesktopVersionCheck({ minVersion }: { minVersion: string }) {
  const [state, setState] = useState<{ version: string; bridge: DesktopBridge } | null>(null);
  useEffect(() => {
    const bridge = (window as Window & { commsDesktop?: DesktopBridge }).commsDesktop;
    if (!bridge) return;
    const version = bridge.version ?? '0.1.0';
    if (compareVersions(version, minVersion) < 0) setState({ version, bridge });
  }, [minVersion]);
  if (!state) return null;

  return (
    <div className="bg-warning text-warning-foreground flex shrink-0 items-center gap-2 px-3 py-1.5">
      <RefreshCw className="h-3.5 w-3.5 shrink-0" />
      <p className="min-w-0 flex-1 text-[12.5px] font-medium">
        This copy of Comms Desktop (v{state.version}) is older than your team’s server supports (v
        {minVersion} or newer). Some things may not work until you update.
      </p>
      {state.bridge.update ? (
        <button
          type="button"
          onClick={() => state.bridge.update?.()}
          className="rounded bg-black/15 px-2 py-0.5 text-[12px] font-semibold hover:bg-black/25"
        >
          Update now
        </button>
      ) : (
        <a
          href={DOWNLOAD}
          target="_blank"
          rel="noreferrer"
          className="rounded bg-black/15 px-2 py-0.5 text-[12px] font-semibold hover:bg-black/25"
        >
          Download the update
        </a>
      )}
    </div>
  );
}
