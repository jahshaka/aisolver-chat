/**
 * aisolver-chat — GENERAL REFERENCE ChatAdapter.
 *
 * The integration template for any host adopting the chat surface. It
 * implements the FULL protocol-v1 ChatAdapter contract on top of a tiny
 * host-supplied backend interface (`ReferenceChatBackend`, ~4 required
 * functions), so a new host writes only its transport and inherits correct
 * lifecycle semantics:
 *
 *   - TERMINAL CLAUSE: exactly one terminal event per send handle
 *     (agent_done | error | rejected | no_responder | transport_error),
 *     nothing after it — enforced here, not in host code.
 *   - Late-subscriber replay: buffered events re-deliver in order (contract
 *     requirement on ChatTurnEventSource).
 *   - agent_started ALWAYS precedes text (D5 clause 2).
 *   - The WHOLE-MESSAGE (non-streaming) turn shape: hosts whose send API
 *     returns a complete reply (the upstream "personas carve-out") map to
 *     agent_started → one text_delta → agent_done. Hosts whose replies
 *     arrive later out-of-band return {kind:'none'} and the adapter emits
 *     the 'no_responder' terminal — replies then flow through the ambient
 *     bus as chat_message frames (the dispatcher pattern).
 *   - A poll-based ambient bus for hosts without websockets.
 *
 * Optional affordances (jobs, uploads, transcription, reactions, forward,
 * URL previews, artifacts, AI assist) default to hidden/no-op unless the
 * backend provides them — the package hides the corresponding UI (risk #8
 * containment upstream).
 *
 * This file is deliberately host-agnostic. A concrete host (e.g. the minds
 * master admin) supplies a ReferenceChatBackend that maps:
 *   fetchMessages → its transcript endpoint
 *   sendMessage   → its send endpoint (whole reply, ask, or none)
 *   roster        → its participants (persona + operator, say)
 *   extra fields  → ride SendTurnOptions.extraBody untouched
 */
import type {
  ChatAdapter,
  ChatTurnHandle,
  ChatTurnLifecycleEvent,
  ChatMessageRecord,
  MessagesPage,
  SendTurnOptions,
  ChatSummary,
  ActiveJob,
  OrchJob,
  Reaction,
  ChatMediaKind,
  ChatTranscribe,
  ChatAmbientBus,
  Unsubscribe,
} from '@aisolver/chat-ui/protocol';
import { CHAT_PROTOCOL_VERSION } from '@aisolver/chat-ui/protocol';
import type { ChatRoster } from '@aisolver/chat-ui/protocol';
import type { ChatAmbientEvent, ChatAmbientEventKind } from '@aisolver/chat-ui/protocol';

// ── The host surface ─────────────────────────────────────────────────

/** What a whole-turn send produced. */
export type ReferenceSendResult =
  | {
      /** The host answered inline with a complete agent reply. */
      kind: 'reply';
      text: string;
      /** Persisted agent message id when the host has one (else null). */
      messageId?: number | null;
      /** Header identity for the streaming bubble; falls back to opts.agent. */
      sender?: { id: number; name: string | null; avatar?: string | null };
    }
  | {
      /** The host suspended on a question to the user (ask/answer hosts). Rendered as a reply turn. */
      kind: 'ask';
      questions: string[];
      sender?: { id: number; name: string | null; avatar?: string | null };
    }
  | {
      /** Send accepted; any reply arrives later via polling/ambient (dispatcher hosts). */
      kind: 'none';
    };

export interface ReferenceChatBackend {
  /** Transcript page. `before` pages older history by message id. */
  fetchMessages(chatId: number, opts?: { before?: number }): Promise<MessagesPage>;
  /** One whole turn. Throw to reject the send (the adapter maps it to a typed rejection). */
  sendMessage(
    chatId: number,
    body: string,
    opts: { replyToMessageId?: number | null; extraBody?: Record<string, unknown>; signal: AbortSignal },
  ): Promise<ReferenceSendResult>;
  /** Chat participants + mentionables. */
  roster(chatId: number): Promise<ChatRoster>;
  /** Authed inline-image URL builder (return '' to render nothing). */
  messageImageUrl?(messageId: number): string;

  // Optional affordances — provide to light the corresponding UI up.
  markRead?(chatId: number, opts?: { signal?: AbortSignal }): Promise<void>;
  react?(messageId: number, emoji: string): Promise<Reaction[]>;
  forward?(targetChatId: number, body: string): Promise<void>;
  listForwardTargets?(): Promise<ChatSummary[]>;
  getActiveJobs?(chatId: number): Promise<ActiveJob[]>;
  getOrchJobs?(): Promise<OrchJob[]>;
  cancelJob?(jobId: number): Promise<void>;
  uploadMedia?(chatId: number, file: File, kind: ChatMediaKind, opts?: { caption?: string }): Promise<void>;
  /** Optional TTS hook — resolve text to spoken audio (e.g. POST your host /tts → audio Blob).
   *  Present ⇒ the per-message ▶ play affordance lights up (with the thread's `tts` prop). */
  speak?(text: string, opts?: { chatId?: number; messageId?: number; signal?: AbortSignal }): Promise<Blob>;
  /** Optional TTS policy probe — return { enabled } from your host (e.g. GET /tts/config). When present,
   *  the ▶ affordance shows only if enabled (host key present + operator switch on). */
  speakConfig?(): Promise<{ enabled: boolean; voices?: string[]; default_voice?: string }>;
  transcribe?: ChatTranscribe;
}

export interface ReferenceAdapterOptions {
  /** Default streaming-bubble identity when a send result carries no sender. */
  agent?: { id: number; name: string | null; avatar?: string | null };
  /** Ambient poll cadence in ms (0 disables polling). Default 0 — whole-turn
   *  hosts usually don't need it; dispatcher hosts should set 3000–10000. */
  pollMs?: number;
  /** Chats the poller watches (dispatcher hosts). */
  pollChatIds?: () => number[];
}

// ── Internals ────────────────────────────────────────────────────────

/** Buffered per-handle event source: late subscribers replay in order (contract). */
function createTurnEvents(): {
  emit: (e: ChatTurnLifecycleEvent) => void;
  source: { subscribe(cb: (e: ChatTurnLifecycleEvent) => void): Unsubscribe };
} {
  const buffer: ChatTurnLifecycleEvent[] = [];
  const subs = new Set<(e: ChatTurnLifecycleEvent) => void>();
  let terminal = false;
  const TERMINALS = new Set(['agent_done', 'error', 'rejected', 'no_responder', 'transport_error']);
  return {
    emit(e) {
      if (terminal) return; // TERMINAL CLAUSE — nothing after the terminal event
      if (TERMINALS.has(e.kind)) terminal = true;
      buffer.push(e);
      for (const cb of subs) cb(e);
    },
    source: {
      subscribe(cb) {
        for (const e of buffer) cb(e);
        subs.add(cb);
        return () => subs.delete(cb);
      },
    },
  };
}

/** Minimal ambient bus with manual publish + optional transcript polling. */
function createAmbientBus(): ChatAmbientBus & { publish(evt: ChatAmbientEvent): void } {
  const subs = new Map<ChatAmbientEventKind, Set<(e: never) => void>>();
  return {
    subscribe(kind, cb) {
      let set = subs.get(kind);
      if (!set) { set = new Set(); subs.set(kind, set); }
      set.add(cb as (e: never) => void);
      return () => { set!.delete(cb as (e: never) => void); };
    },
    publish(evt) {
      const set = subs.get(evt.kind);
      if (set) for (const cb of set) (cb as (e: ChatAmbientEvent) => void)(evt);
    },
  };
}

// ── The adapter ──────────────────────────────────────────────────────

export function createReferenceChatAdapter(
  backend: ReferenceChatBackend,
  opts: ReferenceAdapterOptions = {},
): ChatAdapter & { ambientPublish(evt: ChatAmbientEvent): void; stopPolling(): void } {
  const ambient = createAmbientBus();
  const agent = opts.agent ?? { id: -1, name: 'Agent', avatar: null };

  // Dispatcher-host polling: watch transcripts and surface new messages as
  // ambient chat_message frames (id high-water per chat).
  const highWater = new Map<number, number>();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  if (opts.pollMs && opts.pollMs > 0 && opts.pollChatIds) {
    pollTimer = setInterval(() => {
      for (const chatId of opts.pollChatIds!()) {
        void backend.fetchMessages(chatId).then((page) => {
          const top = page.messages.reduce((m, r) => Math.max(m, r.id), 0);
          const prev = highWater.get(chatId) ?? top; // first sight seeds silently
          highWater.set(chatId, Math.max(prev, top));
          if (top > prev) ambient.publish({ kind: 'chat_message', chat_id: chatId } as ChatAmbientEvent);
        }).catch(() => undefined); // poll failures are silent; next tick retries
      }
    }, opts.pollMs);
  }

  return {
    protocolVersion: CHAT_PROTOCOL_VERSION,

    sendTurn(chatId: number, body: string, sendOpts?: SendTurnOptions): ChatTurnHandle {
      const { emit, source } = createTurnEvents();
      const ac = new AbortController();
      void (async () => {
        try {
          const result = await backend.sendMessage(chatId, body, {
            replyToMessageId: sendOpts?.replyToMessageId ?? null,
            extraBody: sendOpts?.extraBody,
            signal: ac.signal,
          });
          if (result.kind === 'none') { emit({ kind: 'no_responder' }); return; }
          const s = result.sender ?? agent;
          // D5 clause 2: agent_started before any text.
          emit({ kind: 'agent_started', sender_id: s.id, sender_name: s.name, sender_email: null, sender_avatar: s.avatar ?? null });
          const text = result.kind === 'ask'
            ? result.questions.map((q) => q.trim()).filter(Boolean).join('\n\n')
            : result.text;
          if (text) emit({ kind: 'text_delta', text });
          emit({ kind: 'agent_done', message_id: result.kind === 'reply' ? (result.messageId ?? null) : null, stop_reason: result.kind === 'ask' ? 'awaiting_user' : 'end_turn' });
        } catch (e) {
          if (ac.signal.aborted) { emit({ kind: 'transport_error', aborted: true, detail: 'aborted' }); return; }
          // A thrown send maps to the generic http rejection; hosts wanting the
          // typed 409/429 shapes throw an object matching ChatSendRejection.
          const rej = (e as { rejection?: unknown }).rejection;
          emit({
            kind: 'rejected',
            rejection: (rej ?? { kind: 'http', status: 0, detail: (e as Error).message }) as never,
          });
        }
      })();
      return { events: source, abort: () => ac.abort() };
    },

    getMessages: (chatId, o) => backend.fetchMessages(chatId, o),
    markRead: (chatId, o) => backend.markRead?.(chatId, o) ?? Promise.resolve(),
    react: (messageId, emoji) => backend.react?.(messageId, emoji) ?? Promise.resolve([]),
    forward: (targetChatId, body) => backend.forward?.(targetChatId, body) ?? Promise.resolve(),
    listForwardTargets: () => backend.listForwardTargets?.() ?? Promise.resolve([]),
    getRoster: (chatId) => backend.roster(chatId),
    getActiveJobs: (chatId) => backend.getActiveJobs?.(chatId) ?? Promise.resolve([]),
    getOrchJobs: () => backend.getOrchJobs?.() ?? Promise.resolve([]),
    cancelJob: (jobId) => backend.cancelJob?.(jobId) ?? Promise.resolve(),
    uploadMedia: (chatId, file, kind, o) =>
      backend.uploadMedia?.(chatId, file, kind, o) ?? Promise.reject(new Error('uploads not supported by this host')),
    transcribe: backend.transcribe ?? {
      getConfig: () => Promise.resolve({ enabled: false, allowed_engines: [] }),
      pingUsage: () => undefined,
      transcribe: () => Promise.resolve(''),
    },
    messageImageUrl: (messageId) => backend.messageImageUrl?.(messageId) ?? '',
    // TTS add-on (optional-capability rule): expose `speak` ONLY when the backend implements it —
    // present lights the bubble ▶ affordance; absent keeps it hidden (never a stub that throws).
    ...(backend.speak ? { speak: (t: string, o?: { chatId?: number; messageId?: number; signal?: AbortSignal }) => backend.speak!(t, o) } : {}),
    ...(backend.speakConfig ? { speakConfig: () => backend.speakConfig!() } : {}),
    ambient,

    // Extras for the host (not part of the contract):
    ambientPublish: (evt) => ambient.publish(evt),
    stopPolling: () => { if (pollTimer) clearInterval(pollTimer); pollTimer = null; },
  };
}
