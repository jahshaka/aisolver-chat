/**
 * CHAT PROTOCOL v1 — the ChatAdapter interface (program spec §3.4; rulings
 * D3/D4/D5, SD-2). TYPES ONLY — the aisolver implementation arrives in W2
 * (`apps/web/src/v2/chat-adapter/`), the mock in W6.
 *
 * Ground rules:
 *  - `protocolVersion` pins the contract; see `version.ts` for the two
 *    binding D5 clauses (ignore-unknown, agent_started-always).
 *  - The package owns RENDERING; the adapter owns TRANSPORT + host cache
 *    names. All host-side query-cache writes happen behind `onMarkedRead` /
 *    `onIncomingMessage` (SD-2) — the package never names host cache keys.
 *  - Optional members (marked `?`) are feature FLAGS: absent ⇒ the package
 *    hides the affordance (AI-assist menu, URL previews, inline artifacts,
 *    warm-cache, dev chrome). Risk #8 containment.
 *  - Payload/DTO field names keep the verified aisolver wire casing
 *    (snake_case) so the W2 adapter is a pass-through, not a mapper.
 */

import type { ChatProtocolVersion } from './version.js';
import type { ChatAmbientEvent, ChatAmbientEventKind, ChatTurnEvent } from './events.js';
import type { ChatSendRejection } from './errors.js';
import type { ChatRoster } from './roster.js';

export type Unsubscribe = () => void;

// ── Turn transport ───────────────────────────────────────────────────

/**
 * Handle-level lifecycle union: the wire grammar plus three ADAPTER-LOCAL
 * terminal events that never appear on the wire —
 *  - 'rejected'        — the send was refused before a turn started (409/429/
 *    other HTTP; see `errors.ts`).
 *  - 'no_responder'    — send accepted, message persisted, but no agent will
 *    answer THIS turn via the stream. Covers ALL FOUR turn-less 200-JSON
 *    send outcomes (each must map here, NOT to 'rejected'/http):
 *    `no_agents_in_chat` (v2Chats.ts :873/:905) · `routed_to_nobody`
 *    (:967-975) · persona-surface dispatcher-owned early return (:831-836,
 *    replies arrive later as ambient chat_message frames — the accepted
 *    cascade carve-out) · human↔human direct `{ok, agent_response:false}`
 *    (:607-613). A terminal NON-error: consumers end the busy state
 *    silently, exactly as the FE does today.
 *  - 'transport_error' — the send failed BELOW HTTP semantics: fetch threw
 *    (network failure, or `abort()` before the stream opened), or the
 *    response carried no readable body. `aborted` is true when the failure
 *    came from the handle's own `abort()` — consumers stay silent then.
 *
 * TERMINAL CLAUSE (binding, W2): the adapter delivers EXACTLY ONE terminal
 * event per handle — `agent_done` | `error` | 'rejected' | 'no_responder' |
 * 'transport_error' — and nothing after it. When the wire stream closes
 * WITHOUT its own terminal frame the adapter synthesizes one:
 *   - zero turn frames seen ⇒ 'no_responder' (turn-less JSON bodies and the
 *     human-group silent-close case both land here);
 *   - turn frames seen but no terminal (mid-stream abort / connection drop)
 *     ⇒ `agent_done { message_id: null, stop_reason: 'stream_closed' }` —
 *     matching the FE's historical silent-close handling.
 */
export type ChatTurnLifecycleEvent =
  | ChatTurnEvent
  | { kind: 'rejected'; rejection: ChatSendRejection }
  | { kind: 'no_responder' }
  | { kind: 'transport_error'; aborted: boolean; detail: string };

/** Subscription surface of one in-flight turn. D5 ignore-unknown applies to the callback. */
export interface ChatTurnEventSource {
  /** Late subscribers MUST receive any already-buffered events, in order. */
  subscribe(cb: (evt: ChatTurnLifecycleEvent) => void): Unsubscribe;
}

/**
 * One send = one handle. `abort()` is the Stop button — the server persists
 * the partial turn and emits `agent_done` with stop_reason 'user_aborted'
 * (not an error state).
 */
export interface ChatTurnHandle {
  events: ChatTurnEventSource;
  abort(): void;
}

export interface SendTurnOptions {
  /** Reply-to affordance (wire `reply_to_message_id`). */
  replyToMessageId?: number | null;
  /**
   * Extra fields merged into the send body — the module-embed escape hatch
   * (today's `extraSendBody()`: BP/BI/email context). Host-defined keys;
   * the package passes them through opaquely.
   */
  extraBody?: Record<string, unknown>;
}

/**
 * Programmatic send, registered per mounted chatId (W2 context). The
 * aisolver adapter keeps the `tw:chat-send` window-event listener as a
 * PERMANENT compat shim forwarding into this (risk #4 — BP Simulate/Apply
 * keep working with zero BPPage changes).
 */
export type ProgrammaticChatSend = (chatId: number, body: string) => void;

// ── Messages ─────────────────────────────────────────────────────────

/**
 * One persisted message. The protocol pins only the paging key; the full
 * render shape stays with the component tree (`bubbleHelpers.ChatMessage`,
 * which moves into the package in W4) and rides the index signature until
 * then.
 */
export interface ChatMessageRecord {
  id: number;
  [key: string]: unknown;
}

/** `getMessages` page. "Load older" = `getMessages(chatId, {before: oldestLoadedId})`. */
export interface MessagesPage {
  messages: ChatMessageRecord[];
  has_more: boolean;
}

/** One reaction row as the server returns the FULL post-toggle set. */
export interface Reaction {
  emoji: string;
  user_id: number;
  user_name: string | null;
}

/** Forward-target row (aisolver: the mapped `/api/chats` chats+groups union). */
export interface ChatSummary {
  id: number;
  /** 'direct' | 'group' | 'team' | … (host-defined open set). */
  type: string;
  display_name: string;
  subtitle: string;
  avatar: string | null;
  email?: string;
  first_name?: string | null;
  last_name?: string | null;
  is_squad: boolean;
  is_agent: boolean;
  is_butler: boolean;
}

// ── Jobs ─────────────────────────────────────────────────────────────

/** Chat-scoped background job (BackgroundJobPill rows). */
export interface ActiveJob {
  id: number;
  kind: string;
  status: string;
  label: string;
  started_at: string;
}

/**
 * Orchestration-job snapshot row (the "<title> · 2/3 work orders" pill).
 * NOTE — spec §3.4 sketched this member as `getActiveJobCount(): number`;
 * the live endpoint (`/api/jobs/active-count`, `useChatJobs.ts:61-66`)
 * returns the active JOB LIST and the thread filters per-chat client-side,
 * so the contract carries the list (touchpoint #9).
 */
export interface OrchJob {
  id: number;
  title: string;
  origin_chat_id: number | null;
  total: number;
  done: number;
}

// ── Media / speech ───────────────────────────────────────────────────

export type ChatMediaKind = 'image' | 'video';

/** STT admin policy (`/api/v2/transcribe/config`). */
export interface SttConfig {
  enabled: boolean;
  /** e.g. ['cloud', 'web_speech'] */
  allowed_engines: string[];
}

/** Content-free usage ping (browser-engine dictation has no server transcribe call). */
export interface SttUsagePing {
  engine: string;
  chat_id: number;
  duration_ms?: number;
}

export interface ChatTranscribe {
  getConfig(): Promise<SttConfig>;
  /** Fire-and-forget; never throws. */
  pingUsage(ping: SttUsagePing): void;
  /** Cloud-engine transcription of a recorded clip → transcript text ('' = no speech). */
  transcribe(chatId: number, blob: Blob, opts?: { durationMs?: number }): Promise<string>;
}

/** TTS host policy (the SttConfig idiom): whether speech is actually AVAILABLE on this host — the
 *  host reports `enabled: false` when its speech engine/key is missing or the operator disabled TTS,
 *  and the package hides the ▶ affordance instead of showing a button that would fail. */
export interface TtsConfig {
  enabled: boolean;
  /** Voice ids the host accepts (informational; the host clamps regardless). */
  voices?: string[];
  default_voice?: string;
}

/** TTS "speak the response" add-on (optional capability — see `speak?` below). The host owns the
 *  speech engine + its key; the package only ever sees audio bytes. */
export interface SpeakOptions {
  chatId?: number;
  /** Lets the host cache/associate audio per message. */
  messageId?: number;
  /** Voice id — default resolved host-side; the host clamps unknown values. */
  voice?: string;
  format?: 'mp3' | 'opus' | 'aac' | 'flac' | 'wav' | 'pcm';
  /** Stop button aborts an in-flight speak (the markRead signal idiom). */
  signal?: AbortSignal;
}

// ── Enrichment ───────────────────────────────────────────────────────

/** OG/oEmbed link preview (`/api/url-preview`). Non-'ok' statuses render nothing. */
export interface UrlPreview {
  status: 'ok' | 'no_preview' | 'error';
  title?: string | null;
  description?: string | null;
  image_url?: string | null;
  site_name?: string | null;
  provider?: string | null;
  reason?: string;
}

/** Inline-artifact card data (`/api/chat-artifacts/:id`). */
export interface ArtifactMeta {
  artifact: {
    id: number;
    chat_id: number;
    title: string;
    identifier: string;
    /** 'html' | 'pdf' | 'docx' | 'xlsx' | 'pptx' (open set). */
    artifact_type: string;
    saved_to_drive_item_id: number | null;
    created_at: string;
    updated_at: string;
  };
  versions: Array<{ id: number; version: number; size_bytes: number; created_at: string }>;
  latest_version: number | null;
}

export type AiAssistKind = 'clean-chat' | 'clean-whiteboard' | 'build-prompt';

/** Whiteboard scope for `aiAssist('clean-whiteboard', …)`. */
export interface AiAssistScope {
  type: 'project' | 'team';
  id: number;
}

/**
 * Context for an `aiAssist` call (W2 amendment — the sketch signature had no
 * way to carry it): 'clean-chat' / 'build-prompt' are chat-membership-gated
 * and carry `chatId`; 'clean-whiteboard' is scope-gated and carries `scope`.
 */
export interface AiAssistOptions {
  chatId?: number;
  scope?: AiAssistScope;
}

// ── Ambient ──────────────────────────────────────────────────────────

/**
 * Ambient delivery bus (touchpoint #24). The aisolver impl composes the
 * host-side `useLiveEvents` WS singleton + the `useV2LiveBridge` window
 * events — neither ever moves into the package (D4; risk #2:
 * `runFallbackCatchUp` stays host code). D5 ignore-unknown applies.
 */
export interface ChatAmbientBus {
  subscribe<K extends ChatAmbientEventKind>(
    kind: K,
    cb: (evt: Extract<ChatAmbientEvent, { kind: K }>) => void,
  ): Unsubscribe;
}

// ── The adapter ──────────────────────────────────────────────────────

export interface ChatAdapter {
  /** Pins the contract this adapter implements (D5). */
  protocolVersion: ChatProtocolVersion;

  // Turn transport. Rejections and 'no responder' arrive as terminal
  // handle events (see ChatTurnLifecycleEvent); stop = handle.abort().
  sendTurn(chatId: number, body: string, opts?: SendTurnOptions): ChatTurnHandle;

  // Messages.
  getMessages(chatId: number, opts?: { before?: number }): Promise<MessagesPage>;
  /** `signal` lets the thread cancel an in-flight mark on unmount/chat-switch
   *  (W2 amendment — preserves today's AbortController semantics). */
  markRead(chatId: number, opts?: { signal?: AbortSignal }): Promise<void>;
  /** Toggle a reaction; resolves the message's full post-toggle reaction set. */
  react(messageId: number, emoji: string): Promise<Reaction[]>;
  /** `body` is the fully-composed forward text (header included by the caller). */
  forward(targetChatId: number, body: string): Promise<void>;
  listForwardTargets(): Promise<ChatSummary[]>;

  // Roster (D3 — adapter-supplied, never fetched by the package).
  getRoster(chatId: number): Promise<ChatRoster>;
  /** Fire-and-forget prompt-cache warm hint on first composer keystrokes (D3 fold-in). */
  warmCache?(agentId: number, chatId: number): void;

  // Jobs.
  getActiveJobs(chatId: number): Promise<ActiveJob[]>;
  /** All active orchestration jobs (unscoped — consumers filter by origin_chat_id). See OrchJob note. */
  getOrchJobs(): Promise<OrchJob[]>;
  cancelJob(jobId: number): Promise<void>;

  // Media / speech.
  uploadMedia(chatId: number, file: File, kind: ChatMediaKind, opts?: { caption?: string }): Promise<void>;
  transcribe: ChatTranscribe;

  // Enrichment (optional slots — absent ⇒ affordance hidden; risk #8).
  getUrlPreview?(url: string): Promise<UrlPreview>;
  getArtifact?(artifactId: number): Promise<ArtifactMeta>;
  /** Host-authed inline-image URL for `<img src>` (aisolver: cookie-authed same-origin path). */
  messageImageUrl(messageId: number): string;
  aiAssist?(kind: AiAssistKind, text: string, opts?: AiAssistOptions): Promise<string>;
  /** Optional TTS capability: resolve `text` to spoken audio (the caller plays the Blob). Absent ⇒ the
   *  package hides the per-message ▶ play affordance (risk #8 containment — the aiAssist rule). */
  speak?(text: string, opts?: SpeakOptions): Promise<Blob>;
  /** Optional TTS POLICY probe (the transcribe.getConfig idiom): when present, the package queries it
   *  once and shows the ▶ affordance ONLY if `enabled` — so a host missing its speech key can wire
   *  `speak` unconditionally and still hide the button. Absent ⇒ back-compat: `speak`'s presence alone
   *  enables the affordance. */
  speakConfig?(): Promise<TtsConfig>;

  // Ambient + env.
  ambient: ChatAmbientBus;
  /** Dev-chrome gate (tool chips, debug traces). Replaces the in-tree `['version']` env query (risk #6). */
  devChrome?(): Promise<boolean>;

  // Host cache coupling (SD-2 — outbound invalidations live HERE, not in the
  // package: aisolver's ['v2-chats-sidebar'] / ['chats','unread-total'] /
  // ['personas',…] writes move behind these callbacks in W2).
  onMarkedRead?(chatId: number): void;
  onIncomingMessage?(chatId: number, frame: Extract<ChatAmbientEvent, { kind: 'chat_message' }>): void;
}
