/**
 * Programmatic chat send — the imperative handle (protocol
 * `ProgrammaticChatSend`, spec §3.4) + its per-chatId registry.
 *
 * Mounted threads register their own `sendMessage` here (useChatStream);
 * callers invoke `programmaticChatSend(chatId, body)` and the message
 * streams + renders exactly like a typed one. The aisolver adapter keeps a
 * PERMANENT `tw:chat-send` window-event shim forwarding into this registry
 * (risk #4 — BPPage Simulate/Apply + BpSuggestionsDialog keep dispatching
 * the event unchanged until their optional W5 conversion). W4: the shim
 * installer is HOST code (`apps/web/src/v2/chat-adapter/programmaticSend.ts`)
 * — window-event compat is an aisolver concern, not protocol.
 *
 * A Set per chatId (not a single slot) preserves today's semantics exactly:
 * every mounted thread for that chat sends — the window event fanned out to
 * every matching listener before this existed.
 */

import type { ProgrammaticChatSend, Unsubscribe } from './protocol/adapter.js';

const registry = new Map<number, Set<(body: string) => void>>();

/** Register a mounted thread's send for `chatId`. Unsubscribe on unmount. */
export function registerProgrammaticChatSend(
  chatId: number,
  send: (body: string) => void,
): Unsubscribe {
  let set = registry.get(chatId);
  if (!set) {
    set = new Set();
    registry.set(chatId, set);
  }
  set.add(send);
  return () => {
    set.delete(send);
    if (set.size === 0) registry.delete(chatId);
  };
}

/** The imperative handle. No-op when no thread for `chatId` is mounted. */
export const programmaticChatSend: ProgrammaticChatSend = (chatId, body) => {
  const set = registry.get(chatId);
  if (!set) return;
  for (const send of [...set]) send(body);
};
