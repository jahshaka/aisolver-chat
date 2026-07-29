/**
 * ChatAdapter delivery — React context (SD-5).
 *
 * W4 final shape: the host mounts `<ChatAdapterProvider adapter={…}>` ONCE
 * around its authed app (aisolver: App.tsx). The W2 interim per-QueryClient
 * aisolver-adapter fallback is REMOVED (spec W4 item 5) — the package cannot
 * and must not know any concrete adapter; a missing provider is a hard
 * integration error, surfaced loudly instead of silently mis-wiring.
 */

import React, { createContext, useContext } from 'react';
import type { ChatAdapter } from './protocol/adapter.js';

const ChatAdapterContext = createContext<ChatAdapter | null>(null);

export function ChatAdapterProvider({
  adapter,
  children,
}: {
  adapter: ChatAdapter;
  children: React.ReactNode;
}): React.ReactElement {
  return <ChatAdapterContext.Provider value={adapter}>{children}</ChatAdapterContext.Provider>;
}

/** The thread tree's single access point to the contract. */
export function useChatAdapter(): ChatAdapter {
  const fromContext = useContext(ChatAdapterContext);
  if (!fromContext) {
    throw new Error(
      '@aisolver/chat-ui: no ChatAdapter in context — mount <ChatAdapterProvider adapter={…}> around the app',
    );
  }
  return fromContext;
}

// ── Per-adapter cache scoping ────────────────────────────────────────
//
// W2-audit finding 3: package-owned query keys (['chat-ui','dev-chrome'])
// were shared across ALL adapters — a mock adapter (W6 harness) and the app
// adapter would collide in the host QueryClient. Keys that cache an
// ADAPTER-DEPENDENT answer append this stable per-instance id.

let nextAdapterId = 1;
const adapterIds = new WeakMap<ChatAdapter, number>();

/** Stable id for an adapter instance (allocated on first use). */
export function adapterScopeId(adapter: ChatAdapter): number {
  let id = adapterIds.get(adapter);
  if (id === undefined) {
    id = nextAdapterId++;
    adapterIds.set(adapter, id);
  }
  return id;
}
