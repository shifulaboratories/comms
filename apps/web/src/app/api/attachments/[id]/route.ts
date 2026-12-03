import { eq } from '@comms/db';
import { attachments } from '@comms/db';
import { isStorageEnabled, objectResponse } from '@comms/core';
import { db } from '@/server/db';
import { getCurrentUser } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A stored attachment: a redirect to a short-lived presigned link with S3, or
 * the file itself (with Range support) when it lives on this machine's disk.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

  const { id } = await params;
  const att = await db.query.attachments.findFirst({ where: eq(attachments.id, id) });
  if (!att || att.status !== 'stored' || !isStorageEnabled()) {
    return new Response('Not found', { status: 404 });
  }

  // `?rendition=playable` serves the browser-playable copy of a voice memo;
  // everything else gets the original bytes.
  const wantPlayable = new URL(req.url).searchParams.get('rendition') === 'playable';
  const key = wantPlayable ? (att.playableStorageKey ?? att.storageKey) : att.storageKey;
  if (!key) return new Response('Not found', { status: 404 });

  const playable = wantPlayable && att.playableStorageKey;
  return objectResponse(key, {
    contentType: playable ? (att.playableMimeType ?? att.mimeType) : att.mimeType,
    fileName: playable ? null : att.fileName,
    range: req.headers.get('range'),
  });
}
