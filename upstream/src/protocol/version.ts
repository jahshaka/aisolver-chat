/**
 * CHAT PROTOCOL — version constant (ruling D5, program spec
 * docs/specs/2026-07-21-chat-ui-package-program-spec.md §1.1/§3.3).
 *
 * Binding contract clauses (D5) — every ChatAdapter implementation and every
 * server behind one is bound by BOTH:
 *
 * 1. IGNORE-UNKNOWN: clients MUST ignore `ChatTurnEvent` kinds they do not
 *    recognize. New event kinds are additive within a protocol version;
 *    an unknown kind is never an error and must never break the stream.
 *
 * 2. AGENT_STARTED-ALWAYS: servers MUST emit `agent_started` for EVERY agent
 *    turn, before any `text_delta` (factually true platform-wide since the
 *    v2.379 stream fix — module chats bp/bi/email included; aisolver emit
 *    anchors: apps/api/src/routes/v2Chats.ts :658/:749/:1045).
 *
 * The version bumps only on a BREAKING change to the event grammar, the typed
 * rejection surface, the roster shape, or the ChatAdapter members. It stays 1
 * until the first external (non-aisolver) consumer exists.
 */
export const CHAT_PROTOCOL_VERSION = 1 as const;

export type ChatProtocolVersion = typeof CHAT_PROTOCOL_VERSION;
