import { CachedThread } from '@/components/inbox/cached-thread';

/**
 * Shown the instant a conversation is opened, while the server gathers the
 * thread. The list stays put (it lives in the layout above), so moving with
 * j/k swaps only this pane. A thread opened recently on this device draws
 * from the browser's local copy; anything else gets a skeleton in its shape.
 */
export default function ConversationLoading() {
  return <CachedThread />;
}
