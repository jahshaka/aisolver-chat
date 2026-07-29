/**
 * CHAT PROTOCOL v1 — the event grammar (program spec §3.3; basis
 * docs/specs/2026-07-21-agent-chat-harness-preflight.md §1.7).
 *
 * Two event families:
 *  - ChatTurnEvent    — the 9-kind turn stream a `sendTurn` call yields.
 *    On the aisolver wire these are SSE frames (`event: <kind>` +
 *    `data: <JSON payload>`); the union here is the DECODED form: the frame
 *    payload flattened behind a `kind` discriminant. Field names keep the
 *    verified wire casing (snake_case) so transcoding is mechanical.
 *  - ChatAmbientEvent — out-of-band events the host feeds the thread through
 *    `ChatAdapter.ambient` (WS frames + bridge/resume lifecycle). The package
 *    never owns a socket; ambient delivery is entirely adapter-side (D4 —
 *    wsClient/useLiveEvents stay host-side).
 *
 * D5 IGNORE-UNKNOWN RULE (binding): consumers MUST ignore turn/ambient event
 * kinds not in these unions — new kinds are additive within a protocol
 * version and must never break a stream. See `version.ts`.
 *
 * Server emit anchors below are `apps/api/src/routes/v2Chats.ts` at v2.379;
 * client handler anchors are `hooks/useChatStream.ts` (this package).
 */

// ── Turn events ──────────────────────────────────────────────────────

/**
 * Streaming-bubble header identity. Emitted BEFORE any `text_delta` so the
 * header (avatar + name) renders alongside an empty bubble, matching the
 * persisted-message layout. Servers MUST emit this for every agent turn
 * (D5 clause 2). Server :658 (openapi) / :749 (openai_cloud) / :1045
 * (mainline); client :210.
 */
export interface AgentStartedEvent {
  kind: 'agent_started';
  sender_id: number;
  sender_name: string | null;
  sender_email: string | null;
  sender_avatar: string | null;
}

/** Incremental assistant text. Server :674/:762/:1075; client :220. */
export interface TextDeltaEvent {
  kind: 'text_delta';
  text: string;
}

/**
 * Model-fallback re-run restarted generation from zero — consumers MUST
 * clear accumulated turn text so attempts don't concatenate (W2.9/#7).
 * Server :1076; client :223.
 */
export interface StreamResetEvent {
  kind: 'stream_reset';
}

/** One entry of the turn's active-skill set (`skills_active`). */
export interface ActiveSkill {
  name: string;
  kind: 'skill' | 'system';
}

/**
 * Skills loaded for the current turn (auto + explicit + always-on system).
 * One emit per turn carrying the FULL set — consumers replace, not append.
 * Server :1083; client :228.
 */
export interface SkillsActiveEvent {
  kind: 'skills_active';
  skills: ActiveSkill[];
}

/** Tool invocation opened. `id` correlates with `tool_result.tool_use_id`. Server :1079; client :232. */
export interface ToolUseStartEvent {
  kind: 'tool_use_start';
  id?: string;
  name: string;
}

/** Tool input fully streamed. Client treats as a no-op (status waits for `tool_result`). Server :1081; client :237. */
export interface ToolUseCompleteEvent {
  kind: 'tool_use_complete';
  id?: string;
}

/** Tool outcome. `output` is tool-defined (string or JSON). Server :1082; client :239. */
export interface ToolResultEvent {
  kind: 'tool_result';
  tool_use_id: string;
  output: unknown;
}

/** Token usage attached to `agent_done` where the backend reports it. */
export interface TurnUsage {
  input_tokens?: number;
  output_tokens?: number;
}

/**
 * Terminal frame of a successful (or user-aborted) turn. `message_id` is the
 * persisted agent message (null when the turn produced none, e.g. abort
 * before first token). `stop_reason` 'user_aborted' is NOT an error state.
 * Server :701/:783/:1101; client :250.
 */
export interface AgentDoneEvent {
  kind: 'agent_done';
  message_id: number | null;
  user_message_id?: number | null;
  stop_reason?: string;
  failure_code?: string | null;
  rounds?: number;
  usage?: TurnUsage | null;
}

/** Terminal error frame (e.g. `{code: 'provider_error'}`). Server :1269; client :255. */
export interface TurnErrorEvent {
  kind: 'error';
  code: string;
  detail: string;
}

/**
 * The 9-kind turn grammar. All three aisolver backend producers (openapi,
 * cloud + mainline model backends — module chats included since v2.379)
 * speak exactly this union.
 */
export type ChatTurnEvent =
  | AgentStartedEvent
  | TextDeltaEvent
  | StreamResetEvent
  | SkillsActiveEvent
  | ToolUseStartEvent
  | ToolUseCompleteEvent
  | ToolResultEvent
  | AgentDoneEvent
  | TurnErrorEvent;

export type ChatTurnEventKind = ChatTurnEvent['kind'];

// ── Ambient events ───────────────────────────────────────────────────

/**
 * A message landed in a chat (WS `chat_message` fan-out; the sender is
 * deliberately excluded server-side). `message.artifact_id` marks an
 * agent-delivered artifact (auto-open path, `useChatMessages.ts:103`).
 * Extra frame fields ride the index signature — the contract only names
 * what the thread consumes.
 */
export interface ChatMessageAmbient {
  kind: 'chat_message';
  chat_id: number;
  sender_id?: number;
  message?: { artifact_id?: number | null; [key: string]: unknown };
}

/** A background job in this chat changed state (WS frame). */
export interface BackgroundJobStateAmbient {
  kind: 'background_job_state';
  chat_id: number;
}

/** Some orchestration job / work-order transitioned (WS frame; carries no chat scope). */
export interface JobsChangedAmbient {
  kind: 'jobs_changed';
}

/** Chat history was cleared (bridge event `tw:chat_cleared`) — consumers drop paged-in history. */
export interface ChatClearedAmbient {
  kind: 'chat_cleared';
  chat_id: number;
}

/**
 * Compression-handoff lifecycle (bridge trio `tw:compression_*`). While
 * started-and-not-ended for a chat, the composer blocks and sends 409
 * (`ChatSendRejection` kind 'compressing' is the cross-process fallback).
 */
export interface CompressionStartedAmbient {
  kind: 'compression_started';
  chat_id: number;
}
export interface CompressionCompletedAmbient {
  kind: 'compression_completed';
  chat_id: number;
}
export interface CompressionFailedAmbient {
  kind: 'compression_failed';
  chat_id: number;
}

/**
 * Transport resume lifecycle (today `tw:v2-ws-resumed` /
 * `tw:v2-ws-resume-unavailable`, `useChatJobs.ts:151-162`). Both mean
 * "the pipe settled — refetch anything that could have gone stale";
 * `resume_unavailable` additionally means frames may have been LOST.
 */
export interface ResumeAmbient {
  kind: 'resume';
}
export interface ResumeUnavailableAmbient {
  kind: 'resume_unavailable';
}

export type ChatAmbientEvent =
  | ChatMessageAmbient
  | BackgroundJobStateAmbient
  | JobsChangedAmbient
  | ChatClearedAmbient
  | CompressionStartedAmbient
  | CompressionCompletedAmbient
  | CompressionFailedAmbient
  | ResumeAmbient
  | ResumeUnavailableAmbient;

export type ChatAmbientEventKind = ChatAmbientEvent['kind'];
