'use client';

import { useEffect } from 'react';
import { canSoftNavigate, configureInboxNav, softNavigate } from '@/lib/soft-nav';

/**
 * Turns clicks on inbox links (list rows, folder tabs, sidebar folders) into
 * in-browser moves when the browser can draw the destination itself. Runs in
 * the capture phase, ahead of Next's own link handling, and leaves every
 * other click (new tab, other pages, threads it doesn't hold) alone.
 */
export function InboxLinkInterceptor({
  fullscreen,
  enabled,
}: {
  fullscreen: boolean;
  enabled: boolean;
}) {
  useEffect(() => {
    configureInboxNav({ fullscreen, enabled });
  }, [fullscreen, enabled]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const href = a.getAttribute('href');
      if (!href || !canSoftNavigate(href)) return;
      e.preventDefault();
      e.stopPropagation();
      softNavigate(href);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  return null;
}
