/**
 * aisolver-chat — the standalone mount surface.
 *
 * Wraps the upstream V2ChatThread in everything a no-build host cannot
 * provide itself: a React root, a QueryClientProvider, and the SD-5
 * ChatAdapterProvider. One call mounts a fully working chat surface into
 * any element:
 *
 *   const handle = AisolverChat.mountChat(el, {
 *     adapter,                    // your ChatAdapter (see reference-adapter.ts)
 *     chatId: 1,
 *     currentUser: { id: 1, email: 'op@host', name: 'Operator' },
 *   });
 *   handle.unmount();
 *
 * STABLE-ADAPTER CONSTRAINT (upstream W5-audit F2): the adapter reference is
 * captured once at mount. To change adapters, unmount and mount again —
 * never swap the object's identity in place.
 */
import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  V2ChatThread,
  ChatAdapterProvider,
  type V2ChatThreadProps,
  type ChatAdapter,
} from '@aisolver/chat-ui';

/** Everything V2ChatThread accepts, minus the members mountChat supplies or defaults. */
export interface MountChatOptions extends Omit<V2ChatThreadProps, 'adapter' | 'navigate' | 'onOpenArtifact'> {
  adapter: ChatAdapter;
  /** In-app navigation callback. Default: no-op (embedded hosts usually have no router). */
  navigate?: (to: string) => void;
  /** Inline-artifact open handler. Default: no-op (hide-affordance hosts omit getArtifact anyway). */
  onOpenArtifact?: (artifactId: number, version: number) => void;
  /** Provide your own QueryClient to share a cache across multiple mounts. */
  queryClient?: QueryClient;
}

export interface MountedChat {
  unmount(): void;
  /** The QueryClient backing this mount (own or shared) — exposed for host devtools. */
  queryClient: QueryClient;
}

const noop = (): void => undefined;

export function mountChat(el: HTMLElement, opts: MountChatOptions): MountedChat {
  const { adapter, queryClient, navigate, onOpenArtifact, ...threadProps } = opts;
  const qc = queryClient ?? new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  });
  const root: Root = createRoot(el);
  root.render(
    <React.StrictMode>
      <QueryClientProvider client={qc}>
        <ChatAdapterProvider adapter={adapter}>
          <V2ChatThread
            adapter={adapter}
            navigate={navigate ?? noop}
            onOpenArtifact={onOpenArtifact ?? noop}
            {...threadProps}
          />
        </ChatAdapterProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );
  return { unmount: () => root.unmount(), queryClient: qc };
}
