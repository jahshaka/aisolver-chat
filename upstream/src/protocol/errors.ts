/**
 * CHAT PROTOCOL v1 — typed send rejections (program spec §3.3; preflight
 * §1.7). A rejection is the send REFUSING to start a turn — distinct from a
 * `TurnErrorEvent` (turn started, then failed) and from the 'no responder'
 * outcome (send accepted, no agent to answer — a terminal NON-error, see
 * `adapter.ts`).
 *
 * aisolver wire mapping (v2Chats.ts at v2.379 / useChatStream.ts):
 *  - 409 `{error:'chat_compressing', retry_after, since_ms}` (server :403,
 *    client :150-163) → kind 'compressing'. Consumers restore the user's
 *    draft and auto-clear the block after `retryAfter` seconds.
 *  - 429 `{error:'rate_limited', cap_cents, spent_cents}` (server :544-555,
 *    client :168-178) → kind 'rate_limited'. The module turn gates
 *    (`bp_rate_limited` :429/:436, `email_rate_limited` :464/:471) surface as
 *    the SAME kind with `code` set and cap/spent absent. Consumers restore
 *    the draft — the user's text is never lost.
 *  - any other non-2xx → kind 'http'.
 */

/** 409 — a compression handoff is running on this chat. */
export interface ChatCompressingRejection {
  kind: 'compressing';
  /** Seconds until the send is worth retrying (server-provided, default 5). */
  retryAfter: number;
  /** How long the handoff has been running, ms (null when unknown). */
  sinceMs?: number | null;
}

/** 429 — a spend/turn rate gate refused the send before any LLM spend. */
export interface ChatRateLimitedRejection {
  kind: 'rate_limited';
  /** Wire error code: 'rate_limited' | 'bp_rate_limited' | 'email_rate_limited' (open set). */
  code?: string;
  /** Daily cap in cents (the house-key spend gate only). */
  capCents?: number | null;
  spentCents?: number | null;
  /** Human-readable server detail (the module gates send one). */
  detail?: string;
  /** Seconds until retry — the bp/email module gates always send it (60–3600). */
  retryAfterSec?: number;
}

/** Any other non-2xx send response. */
export interface ChatHttpRejection {
  kind: 'http';
  status: number;
  detail?: string;
}

export type ChatSendRejection =
  | ChatCompressingRejection
  | ChatRateLimitedRejection
  | ChatHttpRejection;

export type ChatSendRejectionKind = ChatSendRejection['kind'];
