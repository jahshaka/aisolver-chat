/**
 * Mock ChatAdapter (W6) — a full protocol-v1 implementation over in-memory
 * fixtures. Exercises every contract member with ZERO network: scripted turn
 * streams (agent_started → deltas → agent_done, plus tool/skill/reset/error
 * variants), typed rejections, all four terminal non-wire outcomes, an
 * in-process ambient bus with harness-side triggers, fixture roster/messages/
 * jobs, and working programmatic send (the thread registers itself; the
 * harness drives `programmaticChatSend`).
 *
 * Faithfulness rules:
 *  - It IS a `ChatAdapter` — tsc enforces parity with the aisolver adapter
 *    (spec W6 risk note).
 *  - Handle semantics mirror `aisolverSendTurn` exactly: buffered fan-out,
 *    late-subscriber replay in order, EXACTLY ONE terminal event, nothing
 *    after it. `abort()` follows the TERMINAL CLAUSE (W6-audit F1): mid-stream
 *    (frames already emitted) → partial persisted + synthetic `agent_done
 *    {stop_reason:'stream_closed'}`; pre-stream → `transport_error
 *    {aborted:true}`.
 *  - Tool frames carry the FULL verified wire shapes (W1-audit INFO), not
 *    just the typed minimum: `tool_use_start {index, id, name}`,
 *    `tool_use_complete {id, name, input}`, `tool_result {tool_use_id,
 *    output}` (server pass-through of runAgentTurn's onToolUseStart/
 *    Complete/Result payloads). Extra fields ride the same spread-cast the
 *    aisolver SSE decoder uses, proving consumers tolerate them (D5).
 *  - Store ordering mirrors the server: the user message persists BEFORE the
 *    stream plays; the agent message persists BEFORE `agent_done` fires, so
 *    the hook's invalidate-refetch finds it and the streaming bubble clears
 *    by content-match, exactly like production.
 */

import type {
  ActiveJob,
  ArtifactMeta,
  ChatAdapter,
  ChatAmbientBus,
  ChatAmbientEvent,
  ChatAmbientEventKind,
  ChatSummary,
  ChatTurnHandle,
  ChatTurnLifecycleEvent,
  ChatRoster,
  MessagesPage,
  OrchJob,
  Reaction,
  SttConfig,
  UrlPreview,
  Unsubscribe,
} from '../protocol/index.js';
import { CHAT_PROTOCOL_VERSION } from '../protocol/index.js';
import type { ChatMessage } from '../components/bubbleHelpers.js';
import {
  MOCK_AGENT,
  MOCK_ANALYST,
  MOCK_ARTIFACT_META,
  MOCK_CHAT_ID,
  MOCK_IMAGE_DATA_URL,
  MOCK_STT_CONFIG,
  MOCK_USER,
  mockBackgroundJob,
  mockOrchJob,
  seedForwardTargets,
  seedMessages,
  seedOlderPage,
} from './fixtures.js';

// ── Scenarios ────────────────────────────────────────────────────────

/** One scripted outcome per contract terminal + the notable mid-stream kinds. */
export type MockTurnScenario =
  | 'happy'              // agent_started → deltas → agent_done
  | 'tools'              // + skills_active, two tool lifecycles (one errors)
  | 'stream_reset'       // first attempt discarded mid-stream (model fallback)
  | 'error'              // terminal wire `error` frame mid-turn
  | 'reject_compressing' // 409 → rejected {compressing}
  | 'reject_rate_limited'// 429 → rejected {rate_limited}
  | 'reject_http'        // other non-2xx → rejected {http}
  | 'no_responder'       // send accepted, turn-less outcome
  | 'transport_error';   // fetch-level failure (network refused)

export const MOCK_TURN_SCENARIOS: MockTurnScenario[] = [
  'happy', 'tools', 'stream_reset', 'error',
  'reject_compressing', 'reject_rate_limited', 'reject_http',
  'no_responder', 'transport_error',
];

/** Harness-facing controls beyond the contract. */
export interface MockChatAdapter extends ChatAdapter {
  /** The NEXT sendTurn plays this script, then the mode reverts to 'happy'. */
  primeTurn(scenario: MockTurnScenario): void;
  /** Currently-primed scenario (harness UI state). */
  primedTurn(): MockTurnScenario;
  /** Fire a raw ambient frame into subscribers (D5: unknown kinds are inert). */
  emitAmbient(evt: ChatAmbientEvent): void;
  /** compression_started now → compression_completed after `ms` (default 4s). */
  triggerCompressionCycle(chatId?: number, ms?: number): void;
  /** Background job appears (pill) → delivers a document message ~7s later. */
  triggerBackgroundJob(chatId?: number): void;
  /** Orchestration job 0/3 → ticks every 2.5s → completes (orch pill). */
  triggerOrchJob(chatId?: number): void;
  /** An agent message lands out-of-band (ambient chat_message path). */
  triggerIncomingMessage(chatId?: number): void;
  /** Server-side clear: store empties + chat_cleared frame. */
  triggerChatCleared(chatId?: number): void;
  /** Transport settled (resume) / settled with possible loss (unavailable). */
  triggerResume(kind: 'resume' | 'resume_unavailable'): void;
}

export interface CreateMockAdapterOptions {
  /** Harness call-log sink — every contract call + emitted frame, one line. */
  onEvent?: (line: string) => void;
}

// SSE-decoder-equivalent cast: wire frames carry MORE fields than the typed
// minimum (index/name/input on the tool events) — same spread-shape the
// aisolver adapter emits after JSON-decoding a frame.
const wire = (frame: Record<string, unknown>): ChatTurnLifecycleEvent =>
  frame as unknown as ChatTurnLifecycleEvent;

const TERMINAL_KINDS = new Set(['agent_done', 'error', 'rejected', 'no_responder', 'transport_error']);

/** Word-preserving chunker — chunks re-join to EXACTLY the input (the
 *  persisted body must equal the assembled deltas for content-match clear). */
function chunkText(text: string, wordsPerChunk = 3): string[] {
  const tokens = text.split(/(\s+)/); // keeps separators
  const chunks: string[] = [];
  let current = '';
  let words = 0;
  for (const t of tokens) {
    current += t;
    if (t.trim().length > 0 && ++words >= wordsPerChunk) {
      chunks.push(current);
      current = '';
      words = 0;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

interface ScriptStep {
  /** ms after the previous step. */
  delay: number;
  frame?: ChatTurnLifecycleEvent;
  /** Persist the assembled agent text (before agent_done). */
  persistAgent?: boolean;
}

export function createMockChatAdapter(opts?: CreateMockAdapterOptions): MockChatAdapter {
  const log = (line: string): void => { opts?.onEvent?.(line); };

  // ── Message store (per chat, ascending ids) ────────────────────────
  const store = new Map<number, ChatMessage[]>();
  store.set(MOCK_CHAT_ID, seedMessages());
  let olderAvailable = true; // one older page, then has_more=false
  let nextId = 9500;
  const newId = (): number => nextId++;

  const messagesOf = (chatId: number): ChatMessage[] => {
    let list = store.get(chatId);
    if (!list) { list = []; store.set(chatId, list); }
    return list;
  };

  const appendAgentMessage = (chatId: number, body: string, extra?: Partial<ChatMessage>): ChatMessage => {
    const msg: ChatMessage = {
      id: newId(),
      sender_id: MOCK_AGENT.id,
      sender_name: MOCK_AGENT.name,
      sender_email: MOCK_AGENT.email,
      sender_avatar: null,
      body,
      kind: 'text',
      created_at: new Date().toISOString(),
      ...extra,
    };
    messagesOf(chatId).push(msg);
    return msg;
  };

  const appendUserMessage = (chatId: number, body: string, extra?: Partial<ChatMessage>): ChatMessage => {
    const msg: ChatMessage = {
      id: newId(),
      sender_id: MOCK_USER.id,
      sender_name: MOCK_USER.name,
      sender_email: MOCK_USER.email,
      sender_avatar: null,
      body,
      kind: 'text',
      created_at: new Date().toISOString(),
      ...extra,
    };
    messagesOf(chatId).push(msg);
    return msg;
  };

  // ── Ambient bus (in-process; the harness triggers frames) ──────────
  const ambientSubs = new Map<ChatAmbientEventKind, Set<(evt: ChatAmbientEvent) => void>>();
  const emitAmbient = (evt: ChatAmbientEvent): void => {
    log(`ambient → ${evt.kind}${'chat_id' in evt ? ` (chat ${evt.chat_id})` : ''}`);
    for (const cb of [...(ambientSubs.get(evt.kind) ?? [])]) {
      try { cb(evt); } catch { /* subscriber errors never break the bus */ }
    }
  };
  const ambient: ChatAmbientBus = {
    subscribe<K extends ChatAmbientEventKind>(
      kind: K,
      cb: (evt: Extract<ChatAmbientEvent, { kind: K }>) => void,
    ): Unsubscribe {
      let set = ambientSubs.get(kind);
      if (!set) { set = new Set(); ambientSubs.set(kind, set); }
      const anyCb = cb as (evt: ChatAmbientEvent) => void;
      set.add(anyCb);
      return () => { set.delete(anyCb); };
    },
  };

  // ── Jobs state (the busy-pill scenarios) ───────────────────────────
  const activeJobs = new Map<number, ActiveJob[]>();   // chatId → jobs
  let orchJobs: OrchJob[] = [];

  // ── Turn scripting ─────────────────────────────────────────────────
  let primed: MockTurnScenario = 'happy';

  const agentStartedFrame = (): ChatTurnLifecycleEvent => wire({
    kind: 'agent_started',
    sender_id: MOCK_AGENT.id,
    sender_name: MOCK_AGENT.name,
    sender_email: MOCK_AGENT.email,
    sender_avatar: MOCK_AGENT.avatar,
  });

  /** Build the step list for a scenario. `finalText` steps must re-join to the
   *  exact persisted body (content-match clearing). */
  const buildScript = (scenario: MockTurnScenario, userBody: string): { steps: ScriptStep[]; finalText: string } => {
    const deltas = (text: string, delay = 45): ScriptStep[] =>
      chunkText(text).map((c) => ({ delay, frame: wire({ kind: 'text_delta', text: c }) }));

    switch (scenario) {
      case 'tools': {
        const finalText = 'I pulled the mock metrics: **$128k revenue, +12% growth**. The second tool failed upstream (its chip shows the error state), but the turn itself completed fine.';
        return {
          finalText,
          steps: [
            { delay: 250, frame: agentStartedFrame() },
            { delay: 200, frame: wire({ kind: 'skills_active', skills: [
              { name: 'mock-reporting', kind: 'skill' },
              { name: 'core-memory', kind: 'system' },
            ] }) },
            // FULL wire shapes (W1-audit INFO): index on start; name+input on complete.
            { delay: 300, frame: wire({ kind: 'tool_use_start', index: 0, id: 'toolu_mock_1', name: 'get_mock_metrics' }) },
            { delay: 900, frame: wire({ kind: 'tool_use_complete', id: 'toolu_mock_1', name: 'get_mock_metrics', input: { range: 'Q2', segment: 'all' } }) },
            { delay: 400, frame: wire({ kind: 'tool_result', tool_use_id: 'toolu_mock_1', output: '{"revenue_usd": 128000, "growth": "12%", "list_id=9601": "\\"Mock metrics\\""}' }) },
            { delay: 300, frame: wire({ kind: 'tool_use_start', index: 1, id: 'toolu_mock_2', name: 'fetch_mock_upstream' }) },
            { delay: 700, frame: wire({ kind: 'tool_use_complete', id: 'toolu_mock_2', name: 'fetch_mock_upstream', input: { source: 'warehouse' } }) },
            { delay: 400, frame: wire({ kind: 'tool_result', tool_use_id: 'toolu_mock_2', output: '{"error":"mock upstream timeout after 30s"}' }) },
            ...deltas(finalText),
            { delay: 120, persistAgent: true },
          ],
        };
      }
      case 'stream_reset': {
        const attempt1 = 'Let me answer with the primary model — this attempt is about to be discarded mid-';
        const finalText = 'The primary model fell over mid-generation, so the platform re-ran your turn on the fallback model. You are reading attempt two — attempt one was cleared by the `stream_reset` frame (no concatenation).';
        return {
          finalText,
          steps: [
            { delay: 250, frame: agentStartedFrame() },
            ...deltas(attempt1, 55),
            { delay: 700, frame: wire({ kind: 'stream_reset' }) },
            ...deltas(finalText),
            { delay: 120, persistAgent: true },
          ],
        };
      }
      case 'error': {
        return {
          finalText: '',
          steps: [
            { delay: 250, frame: agentStartedFrame() },
            ...chunkText('Starting a reply that is about to fail terminally —').map((c) => ({ delay: 55, frame: wire({ kind: 'text_delta', text: c }) })),
            { delay: 600, frame: wire({ kind: 'error', code: 'provider_error', detail: 'Mock upstream 529 — the model endpoint is overloaded.' }) },
          ],
        };
      }
      case 'happy':
      default: {
        const quoted = userBody.length > 48 ? `${userBody.slice(0, 48)}…` : userBody;
        const finalText = `Scripted happy-path reply to “${quoted}”. The mock adapter emitted agent_started before this text, is streaming word-group deltas on a ~45ms cadence, and will persist this exact body before agent_done — so the bubble rolls over to a persisted message with no flicker, the same way production does.`;
        return {
          finalText,
          steps: [
            { delay: 300, frame: agentStartedFrame() },
            ...deltas(finalText),
            { delay: 150, persistAgent: true },
          ],
        };
      }
    }
  };

  const sendTurn = (chatId: number, body: string, sendOpts?: { replyToMessageId?: number | null }): ChatTurnHandle => {
    const scenario = primed;
    primed = 'happy'; // one-shot priming
    log(`sendTurn(${chatId}) scenario=${scenario}`);

    // Buffered fan-out — semantics mirror aisolverSendTurn verbatim.
    const buffered: ChatTurnLifecycleEvent[] = [];
    const subscribers = new Set<(evt: ChatTurnLifecycleEvent) => void>();
    let terminalEmitted = false;
    const emit = (evt: ChatTurnLifecycleEvent): void => {
      if (terminalEmitted) return;
      if (TERMINAL_KINDS.has(evt.kind)) terminalEmitted = true;
      buffered.push(evt);
      for (const cb of [...subscribers]) {
        try { cb(evt); } catch { /* consumer errors never break the stream */ }
      }
    };

    let timer: ReturnType<typeof setTimeout> | null = null;
    let assembled = '';
    let aborted = false;

    // Rejections happen BEFORE the user message persists (server pre-gate);
    // transport errors never reach the server at all.
    if (scenario === 'reject_compressing' || scenario === 'reject_rate_limited' || scenario === 'reject_http') {
      const rejection =
        scenario === 'reject_compressing'
          ? { kind: 'compressing' as const, retryAfter: 5, sinceMs: 1800 }
          : scenario === 'reject_rate_limited'
            ? { kind: 'rate_limited' as const, code: 'rate_limited', capCents: 500, spentCents: 512, detail: 'Mock daily cap reached.' }
            : { kind: 'http' as const, status: 503, detail: 'mock upstream unavailable' };
      timer = setTimeout(() => emit({ kind: 'rejected', rejection }), 200);
    } else if (scenario === 'transport_error') {
      timer = setTimeout(() => emit({ kind: 'transport_error', aborted: false, detail: 'NetworkError: mock connection refused' }), 300);
    } else if (scenario === 'no_responder') {
      // Send accepted → user message persists; nothing answers this turn.
      const reply = sendOpts?.replyToMessageId ?? null;
      appendUserMessage(chatId, body, reply ? { reply_to_message_id: reply } : undefined);
      timer = setTimeout(() => emit({ kind: 'no_responder' }), 400);
    } else {
      // Streaming scenarios: user message persists first (server inserts it
      // before the turn runs), then the script plays.
      const reply = sendOpts?.replyToMessageId ?? null;
      appendUserMessage(chatId, body, reply ? { reply_to_message_id: reply } : undefined);
      const { steps, finalText } = buildScript(scenario, body);
      let i = 0;
      const playNext = (): void => {
        if (aborted || terminalEmitted || i >= steps.length) return;
        const step = steps[i++];
        timer = setTimeout(() => {
          if (aborted || terminalEmitted) return;
          if (step.persistAgent) {
            const msg = appendAgentMessage(chatId, finalText);
            emit(wire({
              kind: 'agent_done',
              message_id: msg.id,
              user_message_id: null,
              stop_reason: 'end_turn',
              rounds: scenario === 'tools' ? 2 : 1,
              usage: { input_tokens: 1234, output_tokens: chunkText(finalText).length * 6 },
            }));
            return;
          }
          if (step.frame) {
            if (step.frame.kind === 'text_delta') assembled += (step.frame as { text: string }).text;
            emit(step.frame);
          }
          playNext();
        }, step.delay);
      };
      playNext();
    }

    return {
      events: {
        subscribe(cb: (evt: ChatTurnLifecycleEvent) => void): Unsubscribe {
          for (const evt of [...buffered]) {
            try { cb(evt); } catch { /* ignore */ }
          }
          subscribers.add(cb);
          return () => { subscribers.delete(cb); };
        },
      },
      abort(): void {
        if (terminalEmitted || aborted) return;
        aborted = true;
        if (timer) clearTimeout(timer);
        // Terminal-clause faithful (W6-audit F1; protocol/adapter.ts:47-58):
        // mid-stream abort (turn frames already emitted) synthesizes
        // `agent_done {stop_reason:'stream_closed'}` — the real adapter's
        // close-synthesis path (sendTurn.ts) — with the partial persisted.
        // Only a PRE-stream abort surfaces transport_error {aborted:true}.
        if (buffered.length > 0) {
          const persisted = assembled.length > 0 ? appendAgentMessage(chatId, assembled) : null;
          emit({ kind: 'agent_done', message_id: persisted?.id ?? null, stop_reason: 'stream_closed' });
          log(`abort(${chatId}) — partial ${assembled.length} chars persisted, agent_done synthesized`);
        } else {
          emit({ kind: 'transport_error', aborted: true, detail: 'aborted' });
          log(`abort(${chatId}) — pre-stream, transport_error`);
        }
      },
    };
  };

  // ── The adapter ────────────────────────────────────────────────────
  const adapter: MockChatAdapter = {
    protocolVersion: CHAT_PROTOCOL_VERSION,
    sendTurn,

    async getMessages(chatId, getOpts): Promise<MessagesPage> {
      log(`getMessages(${chatId}${getOpts?.before !== undefined ? `, before=${getOpts.before}` : ''})`);
      if (getOpts?.before !== undefined) {
        const page = olderAvailable && chatId === MOCK_CHAT_ID ? seedOlderPage() : [];
        olderAvailable = false;
        // Same widening the aisolver hook applies to the wire rows
        // (ChatMessage → the protocol's open ChatMessageRecord).
        return { messages: page, has_more: false } as unknown as MessagesPage;
      }
      return {
        messages: [...messagesOf(chatId)],
        has_more: chatId === MOCK_CHAT_ID && olderAvailable,
      } as unknown as MessagesPage;
    },

    async markRead(chatId): Promise<void> {
      log(`markRead(${chatId})`);
    },

    async react(messageId, emoji): Promise<Reaction[]> {
      log(`react(${messageId}, ${emoji})`);
      for (const list of store.values()) {
        const msg = list.find((m) => m.id === messageId);
        if (!msg) continue;
        const current = msg.reactions ?? [];
        const mine = current.findIndex((r) => r.user_id === MOCK_USER.id && r.emoji === emoji);
        msg.reactions = mine >= 0
          ? current.filter((_, i) => i !== mine)
          : [...current, { emoji, user_id: MOCK_USER.id, user_name: MOCK_USER.name ?? null }];
        return msg.reactions;
      }
      return [];
    },

    async forward(targetChatId, body): Promise<void> {
      log(`forward(${targetChatId})`);
      appendUserMessage(targetChatId, body);
    },

    async listForwardTargets(): Promise<ChatSummary[]> {
      log('listForwardTargets()');
      return seedForwardTargets();
    },

    async getRoster(chatId): Promise<ChatRoster> {
      log(`getRoster(${chatId})`);
      const participants = [
        { id: MOCK_USER.id, name: MOCK_USER.name ?? MOCK_USER.email, isAgent: false },
        { id: MOCK_AGENT.id, name: MOCK_AGENT.name, isAgent: true, role: MOCK_AGENT.role, badge: MOCK_AGENT.badge },
      ];
      return {
        participants,
        // Broadened list (butler-style): the analyst is mentionable without
        // being a member — exercises the participants⊂mentionables case.
        mentionables: [
          ...participants,
          { id: MOCK_ANALYST.id, name: MOCK_ANALYST.name, isAgent: true, role: MOCK_ANALYST.role, badge: MOCK_ANALYST.badge },
        ],
      };
    },

    warmCache(agentId, chatId): void {
      log(`warmCache(agent ${agentId}, chat ${chatId}) — fire-and-forget hint received`);
    },

    async getActiveJobs(chatId): Promise<ActiveJob[]> {
      return [...(activeJobs.get(chatId) ?? [])];
    },

    async getOrchJobs(): Promise<OrchJob[]> {
      return [...orchJobs];
    },

    async cancelJob(jobId): Promise<void> {
      log(`cancelJob(${jobId})`);
      for (const [chatId, jobs] of activeJobs) {
        if (jobs.some((j) => j.id === jobId)) {
          activeJobs.set(chatId, jobs.filter((j) => j.id !== jobId));
          emitAmbient({ kind: 'background_job_state', chat_id: chatId });
        }
      }
    },

    async uploadMedia(chatId, file, kind, mediaOpts): Promise<void> {
      log(`uploadMedia(${chatId}, ${file.name}, ${kind})`);
      appendUserMessage(chatId, mediaOpts?.caption ?? '', { image_filename: file.name || 'upload.png' });
      // NOTE (W6-audit F2): the REAL WS fan-out excludes the sender (the hook
      // invalidates after the POST instead — useChatUploads.ts:53). The mock
      // emits the frame anyway as a harmless redundant invalidate; do NOT
      // copy this into a real adapter.
      emitAmbient({ kind: 'chat_message', chat_id: chatId, sender_id: MOCK_USER.id, message: {} });
    },

    transcribe: {
      async getConfig(): Promise<SttConfig> {
        log('transcribe.getConfig()');
        return MOCK_STT_CONFIG;
      },
      pingUsage(ping): void {
        log(`transcribe.pingUsage(${ping.engine}, chat ${ping.chat_id})`);
      },
      async transcribe(chatId): Promise<string> {
        log(`transcribe.transcribe(${chatId})`);
        await new Promise((r) => setTimeout(r, 600));
        return 'This is a mock transcription.';
      },
    },

    async getUrlPreview(url): Promise<UrlPreview> {
      log(`getUrlPreview(${url})`);
      await new Promise((r) => setTimeout(r, 300));
      return {
        status: 'ok',
        title: 'Mock link preview',
        description: 'Served by the mock adapter — no network involved.',
        image_url: MOCK_IMAGE_DATA_URL,
        site_name: 'mock.local',
        provider: 'mock',
      };
    },

    async getArtifact(artifactId): Promise<ArtifactMeta> {
      log(`getArtifact(${artifactId})`);
      return MOCK_ARTIFACT_META;
    },

    messageImageUrl(): string {
      // Pure URL builder — called from RENDER (InlineImage src), so it must
      // never touch the harness log sink (setState-in-render), matching the
      // aisolver adapter's side-effect-free implementation.
      return MOCK_IMAGE_DATA_URL;
    },

    async aiAssist(kind, text): Promise<string> {
      log(`aiAssist(${kind})`);
      await new Promise((r) => setTimeout(r, 500));
      return `【mock ${kind}】 ${text.trim()}`;
    },

    ambient,

    async devChrome(): Promise<boolean> {
      // The harness WANTS the dev chrome (tool chips, skill bars, debug
      // traces) — that is half of what it exists to demonstrate.
      log('devChrome() → true');
      return true;
    },

    onMarkedRead(chatId): void {
      log(`onMarkedRead(${chatId}) — host cache-invalidation callback fired`);
    },

    onIncomingMessage(chatId): void {
      log(`onIncomingMessage(${chatId}) — host cache-invalidation callback fired`);
    },

    // ── Harness controls ───────────────────────────────────────────────
    primeTurn(scenario): void {
      primed = scenario;
      log(`primeTurn(${scenario})`);
    },
    primedTurn(): MockTurnScenario {
      return primed;
    },
    emitAmbient,

    triggerCompressionCycle(chatId = MOCK_CHAT_ID, ms = 4000): void {
      emitAmbient({ kind: 'compression_started', chat_id: chatId });
      setTimeout(() => emitAmbient({ kind: 'compression_completed', chat_id: chatId }), ms);
    },

    triggerBackgroundJob(chatId = MOCK_CHAT_ID): void {
      const job = mockBackgroundJob(newId());
      activeJobs.set(chatId, [...(activeJobs.get(chatId) ?? []), job]);
      emitAmbient({ kind: 'background_job_state', chat_id: chatId });
      setTimeout(() => {
        activeJobs.set(chatId, (activeJobs.get(chatId) ?? []).filter((j) => j.id !== job.id));
        appendAgentMessage(chatId, 'Mock document delivered — the background-job pill you just watched resolved into this message.', { artifact_id: MOCK_ARTIFACT_META.artifact.id });
        emitAmbient({ kind: 'background_job_state', chat_id: chatId });
        emitAmbient({ kind: 'chat_message', chat_id: chatId, sender_id: MOCK_AGENT.id, message: { artifact_id: MOCK_ARTIFACT_META.artifact.id } });
      }, 7000);
    },

    triggerOrchJob(chatId = MOCK_CHAT_ID): void {
      const id = newId();
      let done = 0;
      const total = 3;
      orchJobs = [...orchJobs, mockOrchJob(id, chatId, done, total)];
      emitAmbient({ kind: 'jobs_changed' });
      const tick = (): void => {
        done += 1;
        if (done >= total) {
          orchJobs = orchJobs.filter((j) => j.id !== id);
          appendAgentMessage(chatId, 'Mock orchestration job finished: 3/3 work orders complete.');
          emitAmbient({ kind: 'jobs_changed' });
          emitAmbient({ kind: 'chat_message', chat_id: chatId, sender_id: MOCK_AGENT.id, message: {} });
          return;
        }
        orchJobs = orchJobs.map((j) => (j.id === id ? { ...j, done } : j));
        emitAmbient({ kind: 'jobs_changed' });
        setTimeout(tick, 2500);
      };
      setTimeout(tick, 2500);
    },

    triggerIncomingMessage(chatId = MOCK_CHAT_ID): void {
      appendAgentMessage(chatId, 'Out-of-band message — delivered through the ambient `chat_message` frame, not a turn stream (the persona-surface / dispatcher-owned delivery shape).');
      emitAmbient({ kind: 'chat_message', chat_id: chatId, sender_id: MOCK_AGENT.id, message: {} });
    },

    triggerChatCleared(chatId = MOCK_CHAT_ID): void {
      store.set(chatId, []);
      olderAvailable = false;
      emitAmbient({ kind: 'chat_cleared', chat_id: chatId });
    },

    triggerResume(kind): void {
      emitAmbient({ kind } as ChatAmbientEvent);
    },
  };

  return adapter;
}
