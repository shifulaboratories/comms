import 'server-only';
import type { ThreadMessage } from '@/components/inbox/message-thread';
import type { MessageRow } from '@/server/queries';

/**
 * A stored message, shaped for the thread view.
 *
 * One function for the inbox, Focus and "load earlier", so a message looks the
 * same whichever way it reached the screen.
 */
export function toThreadMessage(m: MessageRow): ThreadMessage {
  const meta = m.metadata as {
    autopilot?: { topicName?: string };
    draftedBy?: { name?: string | null };
    /** Written in an outside inbox (GoHighLevel, HubSpot, Zendesk). */
    connect?: { provider?: string };
    appReminder?: { app?: string };
  } | null;
  const autopilot = meta?.autopilot ?? null;
  return {
    id: m.id,
    body: m.body,
    providerMessageGuid: m.providerMessageGuid,
    authorType: m.authorType,
    direction: m.direction,
    isPrivateNote: m.isPrivateNote,
    status: m.status,
    error: m.error,
    authorName:
      m.authorUser?.name ??
      (autopilot
        ? 'Autopilot'
        : meta?.appReminder
          ? 'Reminder'
          : (meta?.connect?.provider ?? null)),
    appReminder: meta?.appReminder
      ? { app: meta.appReminder.app ?? '', scheduledFor: m.scheduledFor?.toISOString() ?? null }
      : null,
    autopilot: autopilot
      ? { topic: autopilot.topicName ?? '', scheduledFor: m.scheduledFor?.toISOString() ?? null }
      : null,
    draftedByName: meta?.draftedBy?.name || null,
    reactionType: m.reactionType,
    associatedMessageGuid: m.associatedMessageGuid,
    createdAt: m.createdAt,
    sentAt: m.sentAt,
    readAt: m.readAt,
    deliveredAt: m.deliveredAt,
    attachments: m.attachments.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      status: a.status,
      isVoiceMemo: a.isVoiceMemo,
      playable: Boolean(a.playableStorageKey),
      transcript: a.transcript,
      transcriptSource: a.transcriptSource,
      width: a.width,
      height: a.height,
    })),
  };
}
