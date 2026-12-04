import { notFound } from 'next/navigation';
import { requireDbUser } from '@/lib/session';
import { loadThreadPage } from '@/server/thread-page';
import { ThreadRoute } from '@/components/inbox/thread-route';

export const dynamic = 'force-dynamic';

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = await params;
  const user = await requireDbUser();
  const data = await loadThreadPage(conversationId, user);
  if (!data) notFound();
  return <ThreadRoute data={data} />;
}
