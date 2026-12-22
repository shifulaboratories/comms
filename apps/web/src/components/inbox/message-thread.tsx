'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  Loader2,
  AlertCircle,
  Paperclip,
  Lock,
  Mic,
  CloudOff,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { clockTime, dayLabel } from '@/lib/format';
import { markRead } from '@/lib/offline-queue';
import { reservedImageBox } from '@/lib/image-box';
import { carriedAbove, oldestCursor } from '@/lib/thread-history';
import { applyLivePatch, knownRow, patchRow } from '@/lib/live-store';
import { liveDelta } from '@/server/actions/live';
import { loadEarlierMessages } from '@/server/actions/thread';
import { MessageActions } from '@/components/inbox/message-actions';
import { useFeatures } from '@/components/app/features-provider';
import { transcribeVoiceMemo } from '@/server/actions/features';
import { toast } from 'sonner';
import { AutopilotPending } from '@/components/inbox/autopilot-pending';
import { ReminderPending } from '@/components/inbox/reminder-pending';
import {
  Highlighted,
  ThreadFindBar,
  findOffsets,
  type FindMatch,
} from '@/components/inbox/thread-find';

type Attachment = {
  id: string;
  fileName: string | null;
  mimeType: string | null;
  status: string;
  isVoiceMemo?: boolean;
  /** Null when no browser-playable rendition could be produced (e.g. raw CAF). */
  playable?: boolean;
  transcript?: string | null;
  transcriptSource?: string | null;
  /** Pixel size when the bridge reported it; reserves the photo's space. */
  width?: number | null;
  height?: number | null;
};

export type ThreadMessage = {
  id: string;
  body: string | null;
  /** Null until the message has actually left the Mac — can't be reacted to yet. */
  providerMessageGuid?: string | null;
  authorType: 'contact' | 'agent' | 'system' | 'external';
  direction: 'inbound' | 'outbound';
  isPrivateNote: boolean;
  status: string;
  /** Set while a send is parked waiting for an unreachable Mac. */
  error?: string | null;
  authorName: string | null;
  /** For approved shared drafts: whose words these were ("drafted by X"). */
  draftedByName?: string | null;
  /** Set when autopilot wrote this reply: its topic, and when it is due if scheduled. */
  autopilot?: { topic: string; scheduledFor: string | null } | null;
  /** Set on a reminder text an app scheduled for a booking. */
  appReminder?: { app: string; scheduledFor: string | null } | null;
  reactionType: string | null;
  /** For a tapback: the provider guid of the message it decorates. */
  associatedMessageGuid?: string | null;
  createdAt: Date | string;
  sentAt: Date | string | null;
  readAt: Date | string | null;
  deliveredAt: Date | string | null;
  attachments: Attachment[];
};

const REACTION_EMOJI: Record<string, string> = {
  love: '❤️',
  like: '👍',
  dislike: '👎',
  laugh: '😂',
  emphasize: '‼️',
  question: '❓',
};

/**
 * Bridged networks (WhatsApp, Telegram, …) allow any emoji as a reaction,
 * stored verbatim; iMessage tapbacks are stored by name.
 */
function reactionGlyph(name: string): string {
  return REACTION_EMOJI[name] ?? (/\p{Extended_Pictographic}/u.test(name) ? name : '👍');
}

function StatusTick({ message }: { message: ThreadMessage }) {
  if (message.isPrivateNote) return null;
  switch (message.status) {
    case 'queued':
      // A queued message carrying an error is parked waiting for the Mac —
      // say so, rather than letting it look like it's about to go out.
      return message.error ? (
        <span className="text-warning flex items-center gap-1" title={message.error}>
          <CloudOff className="h-3 w-3" />
          waiting
        </span>
      ) : (
        <Clock className="h-3 w-3" />
      );
    case 'sending':
      return <Loader2 className="h-3 w-3 animate-spin" />;
    case 'failed':
      return <AlertCircle className="text-destructive h-3 w-3" />;
    case 'read':
      return <CheckCheck className="text-brand h-3 w-3" />;
    case 'delivered':
      return <CheckCheck className="h-3 w-3" />;
    default:
      return <Check className="h-3 w-3" />;
  }
}

/**
 * On-demand transcription for a memo that arrived without text. Only shown
 * while the optional feature is on; the transcript arrives over realtime.
 */
function TranscribeButton({ attachmentId, onBubble }: { attachmentId: string; onBubble: boolean }) {
  const { voiceTranscription } = useFeatures();
  const [state, setState] = useState<'idle' | 'working'>('idle');
  if (!voiceTranscription) return null;
  return (
    <button
      type="button"
      disabled={state === 'working'}
      onClick={async () => {
        setState('working');
        const res = await transcribeVoiceMemo(attachmentId);
        if (!res.ok) {
          toast.error(res.error);
          setState('idle');
        }
      }}
      className={cn(
        'flex items-center gap-1.5 text-xs underline-offset-2 hover:underline disabled:no-underline',
        onBubble ? 'opacity-90' : 'text-muted-foreground',
      )}
    >
      {state === 'working' ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Mic className="h-3 w-3" />
      )}
      {state === 'working' ? 'Transcribing…' : 'Transcribe'}
    </button>
  );
}

function AttachmentView({ att, onBubble }: { att: Attachment; onBubble: boolean }) {
  const isImage = att.mimeType?.startsWith('image/');

  if (att.status !== 'stored') {
    return (
      <div
        className={cn(
          'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs',
          onBubble ? 'border-white/20 text-current opacity-80' : 'text-muted-foreground',
        )}
      >
        <Loader2 className="h-3 w-3 animate-spin" />
        {att.fileName ?? 'Attachment'} · downloading
      </div>
    );
  }

  // Voice memo: an inline player plus the transcript, which is the whole point
  // — a voice message you can't skim is the worst thing to get in a queue.
  if (att.isVoiceMemo) {
    return (
      <div className="space-y-1.5">
        {att.playable ? (
          <audio
            controls
            preload="metadata"
            src={`/api/attachments/${att.id}?rendition=playable`}
            className="h-9 w-full max-w-[280px]"
          />
        ) : (
          <a
            href={`/api/attachments/${att.id}`}
            target="_blank"
            rel="noreferrer"
            className={cn(
              'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors',
              onBubble ? 'border-white/20 hover:bg-white/10' : 'hover:bg-accent',
            )}
          >
            <Mic className="h-3.5 w-3.5 shrink-0" />
            Voice message — download to play
          </a>
        )}
        {att.transcript && (
          <p
            className={cn(
              'type-body flex gap-1.5 italic',
              onBubble ? 'opacity-90' : 'text-muted-foreground',
            )}
          >
            <Mic className="mt-[3px] h-3 w-3 shrink-0" />
            <span className="not-italic">{att.transcript}</span>
          </p>
        )}
        {!att.transcript && <TranscribeButton attachmentId={att.id} onBubble={onBubble} />}
      </div>
    );
  }

  if (isImage) {
    return (
      <a
        href={`/api/attachments/${att.id}`}
        target="_blank"
        rel="noreferrer"
        className="group/img block overflow-hidden rounded-xl"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/api/attachments/${att.id}`}
          alt={att.fileName ?? 'attachment'}
          // Off-screen photos in a long thread wait until you scroll to them.
          // Known dimensions reserve the space, so the thread doesn't jump
          // as they arrive.
          loading="lazy"
          decoding="async"
          style={reservedImageBox(att.width, att.height)}
          className="ease-smooth max-h-72 max-w-full rounded-xl border transition-transform duration-300 group-hover/img:scale-[1.02]"
        />
      </a>
    );
  }

  return (
    <a
      href={`/api/attachments/${att.id}`}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors',
        onBubble ? 'border-white/20 hover:bg-white/10' : 'hover:bg-accent',
      )}
    >
      <Paperclip className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{att.fileName ?? 'Download attachment'}</span>
    </a>
  );
}

/** Centred pill used for system events and reaction notices. */
function TimelineNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex justify-center py-1">
      <span className="type-caption bg-secondary/70 text-muted-foreground rounded-full px-2.5 py-1">
        {children}
      </span>
    </div>
  );
}

export function MessageThread({
  conversationId,
  messages: windowMessages,
  hasEarlier = false,
  earlierCursor = null,
  canReact = false,
  onReplyTo,
  preview = false,
}: {
  conversationId: string;
  /** The latest page, as the server last rendered it. */
  messages: ThreadMessage[];
  /** History exists above this page; `earlierCursor` is where it starts. */
  hasEarlier?: boolean;
  earlierCursor?: string | null;
  /** Private API available — tapbacks can actually be delivered. */
  canReact?: boolean;
  onReplyTo?: (m: { id: string; body: string | null; guid: string | null }) => void;
  /**
   * Drawn from the browser's local copy while the real page loads: shown, but
   * not acted on (no read receipt; the page that replaces it sends that).
   */
  preview?: boolean;
}) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  // ---- Paged history ----------------------------------------------------------
  // The server renders only the latest page. Older pages load as you scroll up
  // and are remembered here, together with every row the live page has shown,
  // so a row that slides out of the page when new messages arrive stays put.
  const remembered = useRef(new Map<string, ThreadMessage>());
  const seenEdge = useRef<string | null>(null);
  // Both keyed by conversation, so the first render of a newly opened thread
  // can't act on the previous thread's paging state.
  const [loadedState, setLoaded] = useState<{ for: string; cursor: string | null } | null>(null);
  const loaded =
    loadedState?.for === conversationId
      ? { any: true, cursor: loadedState.cursor }
      : { any: false, cursor: null };
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  // Not armed until the first scroll to the bottom: before that the top of the
  // thread is on screen and every open would page in history nobody asked for.
  const [armedFor, setArmedFor] = useState<string | null>(null);
  const armed = armedFor === conversationId;
  const loadingRef = useRef(false);
  const restoreScroll = useRef<{ height: number; top: number } | null>(null);
  const shownFor = useRef(conversationId);

  // Another thread in the same pane: forget the last one's history. Done
  // during render so its rows never flash above the new thread.
  if (shownFor.current !== conversationId) {
    shownFor.current = conversationId;
    remembered.current = new Map();
    seenEdge.current = null;
    restoreScroll.current = null;
  }
  if (earlierCursor) seenEdge.current = oldestCursor(seenEdge.current, earlierCursor);

  useEffect(() => {
    for (const m of windowMessages) remembered.current.set(m.id, m);
  }, [windowMessages]);

  const carried = useMemo(
    () => carriedAbove(remembered.current.values(), windowMessages, earlierCursor),
    // historyVersion: the map is a ref, so a loaded page has to say it changed.
    [windowMessages, earlierCursor, historyVersion],
  );
  const messages = useMemo(
    () => (carried.length ? [...carried, ...windowMessages] : windowMessages),
    [carried, windowMessages],
  );

  const canLoadEarlier = loaded.any ? loaded.cursor !== null : hasEarlier;
  const nextBefore = loaded.any ? loaded.cursor : seenEdge.current;

  const loadEarlier = useCallback(
    async (all = false) => {
      if (loadingRef.current || !canLoadEarlier || !nextBefore) return;
      loadingRef.current = true;
      setLoadingEarlier(true);
      const forConversation = conversationId;
      try {
        const page = await loadEarlierMessages(conversationId, nextBefore, { all });
        if (shownFor.current !== forConversation) return;
        for (const m of page.messages) remembered.current.set(m.id, m);
        const el = scrollRef.current;
        if (el) restoreScroll.current = { height: el.scrollHeight, top: el.scrollTop };
        setLoaded({ for: forConversation, cursor: page.cursor });
        setHistoryVersion((v) => v + 1);
      } finally {
        loadingRef.current = false;
        setLoadingEarlier(false);
      }
    },
    [canLoadEarlier, nextBefore, conversationId],
  );

  // Prepending must not move what you are reading: keep the same message under
  // the same pixel by shifting the scroll by exactly the height that was added.
  useLayoutEffect(() => {
    const anchor = restoreScroll.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    restoreScroll.current = null;
    el.scrollTop = anchor.top + (el.scrollHeight - anchor.height);
  }, [carried]);

  // Scrolling near the top pages in the next chunk, well before you hit it.
  useEffect(() => {
    if (!armed || !canLoadEarlier) return;
    const root = scrollRef.current;
    const target = topRef.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadEarlier();
      },
      { root, rootMargin: '800px 0px 0px 0px' },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [armed, canLoadEarlier, loadEarlier]);
  const nodeRefs = useRef(new Map<string, HTMLDivElement | null>());

  // ---- Find in conversation -------------------------------------------------
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);

  useEffect(() => {
    const open = () => setFindOpen(true);
    window.addEventListener('comms:thread-find', open);
    return () => window.removeEventListener('comms:thread-find', open);
  }, []);

  // Reset when the conversation changes — carrying a query and an index into a
  // different thread would scroll to an arbitrary message.
  useEffect(() => {
    setFindOpen(false);
    setFindQuery('');
    setFindIndex(0);
  }, [conversationId]);

  const matches: FindMatch[] = useMemo(() => {
    const q = findQuery.trim();
    if (q.length < 2) return [];
    const out: FindMatch[] = [];
    for (const m of messages) {
      if (!m.body) continue;
      // System events and tapbacks render as centred pills with no ref and no
      // highlighting, so counting them produced hits that scrolled nowhere.
      if (m.authorType === 'system' || m.reactionType) continue;
      for (const offset of findOffsets(m.body, q)) out.push({ messageId: m.id, offset });
    }
    return out;
  }, [messages, findQuery]);

  /**
   * Tapbacks, grouped onto the message each one decorates.
   *
   * Only those whose target is resolved and present in the loaded thread; the
   * rest keep their own line so a reaction is never silently dropped.
   */
  const reactionsByTarget = useMemo(() => {
    const guids = new Set(
      messages.map((m) => m.providerMessageGuid).filter((g): g is string => Boolean(g)),
    );
    const byTarget = new Map<string, ThreadMessage[]>();
    for (const m of messages) {
      if (!m.reactionType || !m.associatedMessageGuid) continue;
      if (!guids.has(m.associatedMessageGuid)) continue;
      // A removal cancels the reaction rather than adding a second chip.
      const list = byTarget.get(m.associatedMessageGuid) ?? [];
      if (m.reactionType.startsWith('-')) {
        const base = m.reactionType.slice(1);
        byTarget.set(
          m.associatedMessageGuid,
          list.filter((r) => !(r.reactionType === base && r.direction === m.direction)),
        );
        continue;
      }
      list.push(m);
      byTarget.set(m.associatedMessageGuid, list);
    }
    return byTarget;
  }, [messages]);

  /** Tapbacks rendered on a bubble must not also render as their own row. */
  const attachedIds = useMemo(
    () =>
      new Set(
        Array.from(reactionsByTarget.values())
          .flat()
          .map((m) => m.id),
      ),
    [reactionsByTarget],
  );

  // A shrinking result set must not leave the index pointing past the end.
  useEffect(() => setFindIndex(0), [findQuery]);
  const activeMatch = matches[Math.min(findIndex, Math.max(matches.length - 1, 0))] ?? null;

  useEffect(() => {
    if (!activeMatch) return;
    nodeRefs.current
      .get(activeMatch.messageId)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeMatch]);

  function step(delta: 1 | -1) {
    if (matches.length === 0) return;
    setFindIndex((i) => (i + delta + matches.length) % matches.length);
  }

  // Find searches the whole conversation, so it needs the whole conversation.
  useEffect(() => {
    if (findOpen && findQuery.trim().length >= 2 && canLoadEarlier) void loadEarlier(true);
  }, [findOpen, findQuery, canLoadEarlier, loadEarlier]);

  // Keyed on the newest message, not the count: older pages arriving at the
  // top must not yank you to the bottom.
  const lastId = messages[messages.length - 1]?.id;
  useEffect(() => {
    // Don't fight the find bar for the scroll position.
    if (findOpen && findQuery) return;
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    const forConversation = conversationId;
    const t = requestAnimationFrame(() => setArmedFor(forConversation));
    return () => cancelAnimationFrame(t);
  }, [lastId, conversationId, findOpen, findQuery]);

  useEffect(() => {
    if (preview) return;
    // Clear the row's badge now; the server catches up behind it.
    const wasUnread = knownRow<{ id: string; unreadCount?: number }>(conversationId)?.unreadCount;
    patchRow<{ id: string; unreadCount?: number }>(conversationId, (r) =>
      r.unreadCount ? { ...r, unreadCount: 0 } : r,
    );
    void markRead(conversationId).then(() => {
      // The read also lowers the tab and dock count. Its realtime event can
      // land before this page's stream has connected (a fresh load straight
      // onto a thread), so fetch the new numbers rather than wait for it.
      if (wasUnread !== 0)
        void liveDelta({ conversationIds: [], messageIds: [] }).then(applyLivePatch, () => {});
    });
  }, [conversationId, lastId, preview]);

  let lastDay = '';

  /**
   * The last outbound message that the recipient actually opened.
   *
   * Apple gives us a real timestamp here, unlike the tracking pixels every
   * email client relies on — it is accurate, unblockable and not a trick. Only
   * the most recent one is annotated: iMessage shows one read line, and a
   * timestamp under every message you ever sent would be noise.
   */
  const readReceiptId = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i]!;
      if (m.authorType === 'system' || m.reactionType) continue;
      // An inbound reply supersedes the receipt: once they answered, "they
      // read it" stops being the interesting fact.
      if (m.direction === 'inbound') return null;
      if (m.isPrivateNote) continue;
      if (m.readAt) return m.id;
      return null;
    }
    return null;
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ThreadFindBar
        open={findOpen}
        query={findQuery}
        onQueryChange={setFindQuery}
        onClose={() => {
          setFindOpen(false);
          setFindQuery('');
        }}
        matchCount={matches.length}
        activeIndex={matches.length ? Math.min(findIndex, matches.length - 1) : 0}
        onStep={step}
      />
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 md:px-5 md:py-6">
        <div className="mx-auto w-full max-w-[680px] space-y-1">
          <div ref={topRef} />
          {canLoadEarlier && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={() => void loadEarlier()}
                disabled={loadingEarlier}
                className="type-caption text-muted-foreground hover:text-foreground rounded-full px-3 py-1 transition-colors disabled:opacity-60"
              >
                {loadingEarlier ? 'Loading earlier messages…' : 'Load earlier messages'}
              </button>
            </div>
          )}
          {messages.map((m, i) => {
            // A tapback that found its target rides on that bubble instead of
            // taking a line of its own — a heart is a note about a message, and
            // reading "You reacted ❤️" underneath the thing you hearted is a
            // worse rendering of the same fact.
            const attached = m.providerMessageGuid
              ? reactionsByTarget.get(m.providerMessageGuid)
              : undefined;
            const stamp = m.sentAt ?? m.createdAt;
            const day = dayLabel(stamp);
            const showDay = day !== lastDay;
            if (showDay) lastDay = day;

            const dayDivider = showDay ? (
              <div key={`day-${m.id}`} className="flex items-center gap-3 py-4">
                <div className="border-border-strong h-px flex-1 border-t border-dashed" />
                <span className="type-caption text-muted-foreground font-medium">{day}</span>
                <div className="border-border-strong h-px flex-1 border-t border-dashed" />
              </div>
            ) : null;

            if (m.authorType === 'system') {
              return (
                <div key={m.id}>
                  {dayDivider}
                  <TimelineNote>{m.body}</TimelineNote>
                </div>
              );
            }

            if (m.reactionType) {
              if (attachedIds.has(m.id)) return null;
              const base = m.reactionType.replace('-', '');
              const removed = m.reactionType.startsWith('-');
              return (
                <div key={m.id}>
                  {dayDivider}
                  <TimelineNote>
                    {/* `||`, not `??` — an unnamed handle arrives as '' and would
                      render this line starting with a space. */}
                    {m.authorName || (m.direction === 'inbound' ? 'Contact' : 'You')}{' '}
                    {removed ? 'removed a' : 'reacted'} {reactionGlyph(base)}
                  </TimelineNote>
                </div>
              );
            }

            const isOutbound = m.direction === 'outbound';
            const isNote = m.isPrivateNote;

            // Consecutive messages from the same side group together: tighter spacing
            // and a squared-off corner on the joining edge, like iMessage.
            const prev = messages[i - 1];
            const next = messages[i + 1];
            const sameAsPrev =
              !showDay &&
              prev &&
              !prev.reactionType &&
              prev.authorType !== 'system' &&
              prev.direction === m.direction &&
              prev.isPrivateNote === m.isPrivateNote;
            const sameAsNext =
              next &&
              !next.reactionType &&
              next.authorType !== 'system' &&
              next.direction === m.direction &&
              next.isPrivateNote === m.isPrivateNote;

            return (
              <div
                key={m.id}
                ref={(el) => {
                  nodeRefs.current.set(m.id, el);
                }}
              >
                {dayDivider}
                <div
                  className={cn(
                    'group/msg animate-bubble-in flex flex-col',
                    isOutbound ? 'items-end' : 'items-start',
                    sameAsPrev ? 'mt-0.5' : 'mt-3',
                  )}
                >
                  {isOutbound && m.authorName && !isNote && !sameAsPrev && (
                    <span className="type-caption text-muted-foreground mb-1 px-1 font-medium">
                      {m.authorName}
                      {m.draftedByName && (
                        <span className="text-muted-foreground/70 font-normal">
                          {' '}
                          · drafted by {m.draftedByName}
                        </span>
                      )}
                      {m.autopilot?.topic && (
                        <span className="text-muted-foreground/70 font-normal">
                          {' '}
                          · {m.autopilot.topic}
                        </span>
                      )}
                    </span>
                  )}

                  {/**
                   * Full width, with the side chosen by justification.
                   *
                   * This row used to be shrink-to-fit, which left the bubble's
                   * `max-w-[min(78%,46ch)]` resolving its percentage against a
                   * containing block whose width depended on the bubble itself.
                   * Narrow bubbles were fine; ones that actually reached the cap
                   * resolved against an indefinite width and landed on the wrong
                   * side of the thread. `justify-end` reads correctly in both
                   * directions — under `flex-row-reverse` the main axis is
                   * mirrored, so it packs left.
                   */}
                  <div
                    className={cn(
                      'flex w-full items-center justify-end gap-1',
                      isOutbound ? 'flex-row' : 'flex-row-reverse',
                    )}
                  >
                    {onReplyTo && !isNote && (
                      <MessageActions
                        conversationId={conversationId}
                        messageId={m.id}
                        canReact={canReact && Boolean(m.providerMessageGuid)}
                        side={isOutbound ? 'right' : 'left'}
                        onReply={() =>
                          onReplyTo({
                            id: m.id,
                            body: m.body,
                            guid: m.providerMessageGuid ?? null,
                          })
                        }
                      />
                    )}
                    <div
                      className={cn(
                        'type-body shadow-xs max-w-[min(78%,46ch)] space-y-2 px-3.5 py-2',
                        // Rounded 18px everywhere, squared on the grouped edge.
                        'rounded-[1.15rem]',
                        isOutbound
                          ? sameAsPrev && sameAsNext
                            ? 'rounded-br-md rounded-tr-md'
                            : sameAsPrev
                              ? 'rounded-tr-md'
                              : sameAsNext
                                ? 'rounded-br-md'
                                : ''
                          : sameAsPrev && sameAsNext
                            ? 'rounded-bl-md rounded-tl-md'
                            : sameAsPrev
                              ? 'rounded-tl-md'
                              : sameAsNext
                                ? 'rounded-bl-md'
                                : '',
                        isNote
                          ? 'border-warning/35 bg-warning-muted text-foreground border'
                          : isOutbound
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-secondary text-secondary-foreground',
                      )}
                    >
                      {isNote && (
                        <p className="type-micro text-warning flex items-center gap-1">
                          <Lock className="h-2.5 w-2.5" />
                          Internal note
                        </p>
                      )}
                      {m.body && (
                        <p className="whitespace-pre-wrap break-words">
                          {findQuery.trim().length >= 2 ? (
                            <Highlighted
                              text={m.body}
                              query={findQuery.trim()}
                              activeOffset={
                                activeMatch?.messageId === m.id ? activeMatch.offset : undefined
                              }
                            />
                          ) : (
                            m.body
                          )}
                        </p>
                      )}
                      {m.attachments.map((a) => (
                        <AttachmentView key={a.id} att={a} onBubble={isOutbound && !isNote} />
                      ))}
                    </div>
                  </div>

                  {/* Tapbacks, sitting on the bubble they decorate. Overlapping
                    it the way Messages does, so it reads as a mark on the
                    message rather than a reply to it. */}
                  {attached && attached.length > 0 && (
                    <div
                      className={cn(
                        '-mt-2 flex gap-0.5',
                        isOutbound ? 'mr-2 flex-row-reverse' : 'ml-2',
                      )}
                    >
                      {attached.map((r) => (
                        <span
                          key={r.id}
                          title={`${r.authorName || (r.direction === 'inbound' ? 'They' : 'You')} reacted`}
                          className="bg-surface shadow-xs rounded-full border px-1.5 py-0.5 text-[11px] leading-none"
                        >
                          {reactionGlyph(r.reactionType!.replace('-', ''))}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Timestamp only on the last message of a group — cuts visual noise a lot. */}
                  {!sameAsNext && (
                    <div
                      className={cn(
                        'type-caption text-muted-foreground mt-1 flex items-center gap-1 px-1',
                        isOutbound && 'flex-row-reverse',
                      )}
                    >
                      <span className="tabular">{clockTime(stamp)}</span>
                      {isOutbound && <StatusTick message={m} />}
                    </div>
                  )}

                  {m.autopilot?.scheduledFor && m.status === 'queued' && (
                    <AutopilotPending messageId={m.id} scheduledFor={m.autopilot.scheduledFor} />
                  )}

                  {m.appReminder?.scheduledFor && m.status === 'queued' && (
                    <ReminderPending messageId={m.id} scheduledFor={m.appReminder.scheduledFor} />
                  )}

                  {m.id === readReceiptId && (
                    <div className="type-caption text-muted-foreground mt-0.5 flex items-center gap-1 px-1">
                      <CheckCheck className="text-brand h-3 w-3" />
                      <span>
                        Read <span className="tabular">{clockTime(m.readAt)}</span>
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      </div>
    </div>
  );
}
