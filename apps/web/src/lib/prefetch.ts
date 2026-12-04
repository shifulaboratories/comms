import type { useRouter } from 'next/navigation';
import { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types';

type Router = ReturnType<typeof useRouter>;

/**
 * Fully prefetch a conversation, data included.
 *
 * The default prefetch of a dynamic page stops at its loading boundary, which
 * only saves the skeleton. A full prefetch renders the thread too, so opening
 * it is a cache hit. The client cache is dropped on every realtime refresh, so
 * a prefetched thread can't hide a message that arrived after it.
 */
export function prefetchConversation(router: Router, href: string) {
  router.prefetch(href, { kind: PrefetchKind.FULL });
}
