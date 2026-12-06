/**
 * Desktop notifications for new customer messages, and the tab title / dock
 * badge count.
 *
 * Comms runs on a server people reach from their own browsers, so this is
 * how "a customer just texted" gets past a background tab: the OS
 * notification centre, the number in the tab title, and the badge on the
 * installed app's dock icon.
 */
import { conversationName } from './naming';

export interface NotifiableRow {
  id: string;
  status: string;
  kind: string;
  mutedAt: Date | string | null;
  assigneeId: string | null;
  isGroup: boolean;
  title: string | null;
  providerChatGuid: string;
  contact?: { displayName?: string | null; identities?: { value: string }[] } | null;
}

export interface NotifiableMessage {
  id: string;
  body: string | null;
  direction: string;
  authorType: string;
  isPrivateNote: boolean;
  reactionType: string | null;
  createdAt: Date | string;
  attachments: { mimeType: string | null }[];
}

export interface DesktopAlert {
  /** Also the notification tag, so two tabs showing it collapse into one. */
  messageId: string;
  /** Empty when the alert isn't about one thread; a click then opens the inbox. */
  conversationId: string;
  title: string;
  body: string;
}

/** A message older than this is a catch-up, not news. */
const FRESH_MS = 2 * 60_000;

/**
 * Which of the just-created messages deserve an OS notification.
 *
 * The same "yours to answer" rule as the badge: a customer (not a teammate,
 * not a reaction) wrote in a thread that is unmuted, a person rather than a
 * machine, and assigned to you or to nobody. The thread you are looking at
 * in a focused window is skipped, because you already saw it.
 */
export function pickAlerts(input: {
  rows: NotifiableRow[];
  messages: Record<string, NotifiableMessage[]>;
  createdIds: ReadonlySet<string>;
  userId: string;
  watching: string | null;
  now?: number;
}): DesktopAlert[] {
  const now = input.now ?? Date.now();
  const rows = new Map(input.rows.map((r) => [r.id, r]));
  const out: DesktopAlert[] = [];
  for (const [conversationId, list] of Object.entries(input.messages)) {
    const row = rows.get(conversationId);
    if (!row) continue;
    if (row.mutedAt) continue;
    if (row.kind !== 'person' && row.kind !== 'unknown') continue;
    if (row.status === 'closed' || row.status === 'snoozed') continue;
    if (row.assigneeId && row.assigneeId !== input.userId) continue;
    if (conversationId === input.watching) continue;
    for (const m of list) {
      if (!input.createdIds.has(m.id)) continue;
      if (m.direction !== 'inbound' || m.authorType !== 'contact') continue;
      if (m.isPrivateNote || m.reactionType) continue;
      if (now - new Date(m.createdAt).getTime() > FRESH_MS) continue;
      out.push({
        messageId: m.id,
        conversationId,
        title: conversationName({
          contactName: row.contact?.displayName,
          contactAddress: row.contact?.identities?.[0]?.value,
          chatGuid: row.providerChatGuid,
          title: row.title,
          isGroup: row.isGroup,
        }),
        body: previewOf(m),
      });
    }
  }
  return out;
}

function previewOf(m: NotifiableMessage): string {
  const text = m.body?.trim();
  if (text) return text.length > 160 ? `${text.slice(0, 157)}…` : text;
  const mime = m.attachments[0]?.mimeType ?? '';
  if (mime.startsWith('image/')) return 'Sent a photo';
  if (mime.startsWith('video/')) return 'Sent a video';
  if (mime.startsWith('audio/')) return 'Sent a voice message';
  return m.attachments.length ? 'Sent an attachment' : 'New message';
}

/** `(3) Comms`, idempotent: an existing count prefix is replaced, not stacked. */
export function titleWithCount(title: string, count: number): string {
  const base = title.replace(/^\(\d+\+?\)\s*/, '');
  if (count <= 0) return base;
  return `(${count > 99 ? '99+' : count}) ${base}`;
}

// ---- Browser side ----------------------------------------------------------

const PREF_KEY = 'comms:desktop-notifications';

export type DesktopPref = 'on' | 'off';

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

/** On only once the browser allows it and the person hasn't switched it off here. */
export function desktopAlertsEnabled(): boolean {
  if (!notificationsSupported() || Notification.permission !== 'granted') return false;
  try {
    return localStorage.getItem(PREF_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setDesktopPref(pref: DesktopPref): void {
  try {
    localStorage.setItem(PREF_KEY, pref);
  } catch {
    /* private window: permission alone decides */
  }
}

/**
 * Show one alert. Through the service worker when there is one, so a click
 * focuses the installed app's window; otherwise a plain page notification.
 *
 * Several open tabs all see the same event. The tag collapses their alerts
 * into one, and the claim below stops the rest from even trying.
 */
export async function showDesktopAlert(alert: DesktopAlert): Promise<void> {
  if (!claim(alert.messageId)) return;
  const url = alert.conversationId ? `/inbox/${alert.conversationId}` : '/inbox';
  const options: NotificationOptions = {
    body: alert.body,
    tag: alert.messageId,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url },
  };
  const desktop = desktopBridge();
  try {
    // Comms Desktop shows page notifications, not service worker ones.
    const reg = desktop ? undefined : await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(alert.title, options);
      return;
    }
  } catch {
    /* fall through to a page notification */
  }
  const n = new Notification(alert.title, options);
  n.onclick = () => {
    desktop?.focus();
    window.focus();
    window.location.assign(url);
    n.close();
  };
}

function claim(id: string): boolean {
  try {
    const key = `comms:alerted:${id}`;
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, String(Date.now()));
    // Keep the claims from piling up.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith('comms:alerted:')) continue;
      if (Date.now() - Number(localStorage.getItem(k)) > 10 * 60_000) localStorage.removeItem(k);
    }
    return true;
  } catch {
    return true;
  }
}

/** The installed app's dock / taskbar badge. Quietly does nothing in a plain tab. */
export function setDockBadge(count: number): void {
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  desktopBridge()?.setBadge(count);
  try {
    if (count > 0) void nav.setAppBadge?.(count)?.catch(() => {});
    else void nav.clearAppBadge?.()?.catch(() => {});
  } catch {
    /* unsupported */
  }
}

/**
 * What Comms Desktop (apps/desktop) offers the page it shows: the taskbar /
 * dock badge and bringing its window forward. Absent in a browser.
 */
interface DesktopBridge {
  setBadge(count: number): void;
  focus(): void;
}

function desktopBridge(): DesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { commsDesktop?: DesktopBridge }).commsDesktop;
}
