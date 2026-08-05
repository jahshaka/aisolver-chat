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

/** Theme setting: the stylesheet's entire palette compiles to var(--…) references, and the dark
 *  values ship in the bundle behind a `.dark` class (styles.css, from upstream/tokens.css) — so the
 *  theme is purely a class on the MOUNT ELEMENT. 'auto' follows the OS (prefers-color-scheme) live.
 *  Default 'light' = the pre-feature behavior, byte-identical for existing hosts. */
export type ChatTheme = 'light' | 'dark' | 'auto';

/** Everything V2ChatThread accepts, minus the members mountChat supplies or defaults. */
export interface MountChatOptions extends Omit<V2ChatThreadProps, 'adapter' | 'navigate' | 'onOpenArtifact'> {
  adapter: ChatAdapter;
  /** In-app navigation callback. Default: no-op (embedded hosts usually have no router). */
  navigate?: (to: string) => void;
  /** Inline-artifact open handler. Default: no-op (hide-affordance hosts omit getArtifact anyway). */
  onOpenArtifact?: (artifactId: number, version: number) => void;
  /** Provide your own QueryClient to share a cache across multiple mounts. */
  queryClient?: QueryClient;
  /** 'light' (default) | 'dark' | 'auto' (follow the OS, live). Runtime switch: handle.setTheme(). */
  theme?: ChatTheme;
}

export interface MountedChat {
  unmount(): void;
  /** The QueryClient backing this mount (own or shared) — exposed for host devtools. */
  queryClient: QueryClient;
  /** Switch the theme at runtime (per-mount — two mounts can disagree). */
  setTheme(theme: ChatTheme): void;
}

const noop = (): void => undefined;

export function mountChat(el: HTMLElement, opts: MountChatOptions): MountedChat {
  const { adapter, queryClient, navigate, onOpenArtifact, theme, ...threadProps } = opts;
  const qc = queryClient ?? new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  });

  // Theme management — a `dark` class on the mount element; custom properties cascade from there.
  const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let mode: ChatTheme = theme ?? 'light';
  const applyTheme = (): void => {
    const dark = mode === 'dark' || (mode === 'auto' && !!media?.matches);
    el.classList.toggle('dark', dark);
  };
  const onMediaChange = (): void => { if (mode === 'auto') applyTheme(); };
  media?.addEventListener?.('change', onMediaChange);
  applyTheme();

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
  return {
    unmount: () => {
      media?.removeEventListener?.('change', onMediaChange);
      el.classList.remove('dark');
      root.unmount();
    },
    queryClient: qc,
    setTheme: (t: ChatTheme) => { mode = t; applyTheme(); },
  };
}
