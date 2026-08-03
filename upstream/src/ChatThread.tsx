/**
 * V2ChatThread — fresh body-only v2 chat surface shared between the
 * /v2/chat page (main pane) and the dashboard ChatCell embed. Karsten
 * 2026-05-31: "users can switch between the dashboard chat and the
 * main chat with no differences" — this is the single component that
 * makes that true.
 *
 * Owns everything from the moment a chat is selected:
 *   • messages query (paginated via /api/chats/:id/messages?before=N)
 *   • streaming send (SSE → text_delta / tool_use_* / tool_result /
 *     agent_done frames; AbortController-cancellable via Stop)
 *   • optimistic user bubble + streaming agent bubble + tool chips
 *   • async-task pills (worker dual-emits to v2 WS bus)
 *   • reply-quote draft state (WhatsApp pattern)
 *   • per-message emoji reactions
 *   • debug trace pill (peeled from chat_messages.metadata)
 *   • mark-as-read on chat open
 *   • per-chat draft persisted in sessionStorage
 *   • auto-scroll to bottom
 *
 * Does NOT own:
 *   • the chat header chrome (chat name, Schedules, ChatActionsMenu)
 *     — that lives on the parent surface (V2ChatPage shows it;
 *       ChatCell delegates to LayoutView's cell wrapper)
 *   • the artifact preview pane / lightbox — the parent decides
 *     whether an artifact click swaps a right pane or opens an
 *     overlay (via the onOpenArtifact prop)
 *   • the sidebar, dialogs, AppHeader, grid
 *   • the realtime connection — W4: the host owns the socket lifecycle
 *     (aisolver: `useLiveEvents` mounted at App root) and delivers frames
 *     through `adapter.ambient` only. The pre-W4 in-tree refcounted
 *     `useLiveEvents(true)` call is gone with the relocation.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChatUser } from './protocol/roster.js';
import { SimpleMarkdown } from './primitives/SimpleMarkdown.js';
import { BackgroundJobPill } from './components/BackgroundJobPill.js';
import { Avatar } from './primitives/Avatar.js';
import { extractPreviewableUrls } from './components/UrlPreviewCard.js';
import {
  type ReplyableMessage,
  type ReactionEmoji,
} from './components/MessageActions.js';
import {
  type ChatMessage,
  splitOffDebugTrace,
} from './components/bubbleHelpers.js';
import { DebugTraceBlock, ToolUseChip } from './components/ChatChips.js';
import { MessageBubble } from './components/MessageBubble.js';
import { MessageComposer, type ComposerBridge } from './components/MessageComposer.js';
import { useChatMessages, type MessagesResponse } from './hooks/useChatMessages.js';
import { useChatJobs } from './hooks/useChatJobs.js';
import { useChatStream } from './hooks/useChatStream.js';
import { ChatAdapterProvider, useChatAdapter, adapterScopeId } from './context.js';
import type { ChatAdapter } from './protocol/adapter.js';

// ── Types ────────────────────────────────────────────────────────────

export type { ChatMessage } from './components/bubbleHelpers.js';

// The 4 slow generation tools (generate_artifact / generate_image /
// generate_document / ask_fresh_agent) are normal tool calls; progress
// renders via the in-line ToolUseChip on the agent bubble (see
// USER_VISIBLE_SLOW_TOOLS below). There are no separate async-task
// pills or async_task_* SSE channels.

/** Tool names whose chips should render to ALL users (not just dev).
 *  Fast tools (50ms get_my_lists) stay dev-only so the chat doesn't
 *  fill with chip noise; the 4 slow generation tools take 5-90s and
 *  the user needs visual progress. */
const USER_VISIBLE_SLOW_TOOLS = new Set([
  'generate_artifact',
  'generate_image',
  'generate_document',
  'ask_fresh_agent',
]);

/** User-facing labels keyed by tool name. Falls back to the raw tool
 *  name when the lookup misses (dev-mode chips for other tools). */
const USER_VISIBLE_SLOW_TOOLS_LABELS: Record<string, string> = {
  generate_artifact: 'Building artifact…',
  generate_image: 'Generating image…',
  generate_document: 'Building document…',
  ask_fresh_agent: 'Asking a fresh consultant…',
};

interface AsyncTaskApiRow {
  id: number;
  kind: 'ask_fresh_agent' | 'generate_document' | 'generate_image' | 'generate_artifact';
  user_facing_label: string;
  started_at: string | null;
  created_at: string;
  status: string;
}

// ── Props ────────────────────────────────────────────────────────────

export interface V2ChatThreadProps {
  /** SD-5 override: adapter for THIS thread instance (wrapped in its own
   *  provider so the whole subtree — composer, hooks, chips — reads it).
   *  Default: the ambient ChatAdapterProvider context (the app adapter).
   *  The W6 mock dev-harness mounts the thread with this prop. */
  adapter?: ChatAdapter;
  chatId: number;
  currentUser: ChatUser;
  navigate: (to: string) => void;
  /** v2.102 — when the counterpart is a hosted model agent, on the user's
   *  FIRST keystroke in this chat (per session), fire a background
   *  prompt-cache pre-warm so their next chat turn hits a warm cache.
   *  Backend de-dupes via freshness check (skips if recent activity).
   *  Omit / leave undefined for other agents and human chats —
   *  no warm fires in that case. */
  warmCacheAgentUserId?: number;
  /** Open an artifact — page surface swaps a right pane; embedded
   *  callers open a lightbox overlay. */
  onOpenArtifact: (artifactId: number, version: number) => void;
  /** Fires when an AGENT delivers an artifact (create OR update) into THIS chat.
   *  The delivery `chat_message` carries artifact_id; the "📊 Building…" kickoff
   *  does NOT — so this fires only AFTER the artifact is created + persisted +
   *  its tile hits the chat, never before. The page surface uses it to AUTO-OPEN
   *  the artifact pane (switching to the new one if another was open — versioning
   *  is handled by ArtifactPane). Embedded/mobile surfaces omit it (no auto-open). */
  onAgentArtifact?: (artifactId: number) => void;
  /** Fires when the streaming state flips. The page chrome uses it to
   *  flip the Send/Stop indicator in ChatActionsMenu; the embed
   *  ignores it. */
  onIsStreamingChange?: (busy: boolean) => void;
  /** Imperative stop handle the parent can wire into a header button.
   *  Filled in via useEffect mount; null until then. */
  registerStopHandle?: (stop: (() => void) | null) => void;
  /** Cosmetic: when true, slightly tighter padding for in-cell rendering. */
  embedded?: boolean;
  /** A1: read-only view (Telegram channel mirror) — hides the composer; the
   *  conversation is driven from Telegram, not the web. */
  readOnly?: boolean;
  /** Popover-only VISUAL filter (default false). When true, hides non-chat
   *  chrome — system_progress/system rows, skill bars, tool chips, the
   *  background-job pill row, and debug blocks — so the thread renders chat
   *  text + artifacts only. View-only: nothing is suppressed in the query/DB,
   *  so the 1:1 chat (flag off) keeps full fidelity; the user can pop to it to
   *  see everything. Used by the butler popover (AgentOverlay). */
  chatOnly?: boolean;
  /** Extra fields merged into the send POST body. Lets the butler popover
   *  inject its `location: { module }` concierge context. Default: nothing
   *  extra (the 1:1 chat + dashboard send `{ body, reply_to_message_id? }`). */
  extraSendBody?: () => Record<string, unknown>;
  /** Enable the composer right-click AI menu (✨ AI Clean / 🛠 Builder on
   *  selected text). Opt-in (default off) — only the main 1:1 chat page passes
   *  it; the dashboard cell + butler popover omit it. Spec 2026-06-27. */
  composerAIAssist?: boolean;
  /** Hide the per-bubble side actions (reaction / reply / copy). Opt-in
   *  (default off). The action cluster is `shrink-0` and (being
   *  `invisible`, not `hidden`) reserves ~98px beside EVERY bubble even
   *  when unhovered — which squashes text in narrow embeds. Narrow surfaces
   *  (BP columns, dashboard chat cells) pass this so the bubble reclaims
   *  that side space. The 92% width cap is unchanged. */
  hideBubbleActions?: boolean;
  /** Hide the composer's left-side buttons (📎 attach + 😀 emoji) so the
   *  text input spans the full composer width. Opt-in (default off). For
   *  narrow embeds where the two buttons crowd the input. */
  hideComposerExtras?: boolean;
  /** Composer textarea row count. Defaults to 1 when `embedded`, else 2.
   *  Embedded narrow chats (BP columns) pass 2 for a taller two-line entry
   *  box like the main chat. */
  composerRows?: number;
  /** TTS "speak the response" add-on. Opt-in (default off) — when on AND the adapter implements the
   *  optional `speak` capability, assistant bubbles get a hover-reveal ▶ play action that speaks the
   *  message (audio resolved host-side; the package never holds a speech key). Either half absent ⇒
   *  the affordance is hidden — the composerAIAssist double-gate pattern. */
  tts?: boolean;
  /** Voice id passed through to `speak` (host-validated/clamped; see `speakConfig().voices` for the
   *  host's accepted set). Omit for the host default. */
  ttsVoice?: string;
}

// ────────────────────────────────────────────────────────────────────
// Component
// ────────────────────────────────────────────────────────────────────

export function V2ChatThread({ adapter, ...props }: V2ChatThreadProps): React.ReactElement {
  // Prop override (SD-5): nest a provider so every context read below —
  // this component AND its subtree — resolves to the per-instance adapter.
  if (adapter) {
    return (
      <ChatAdapterProvider adapter={adapter}>
        <ChatThreadInner {...props} />
      </ChatAdapterProvider>
    );
  }
  return <ChatThreadInner {...props} />;
}

function ChatThreadInner({
  chatId, currentUser, navigate,
  warmCacheAgentUserId,
  onOpenArtifact,
  onAgentArtifact,
  onIsStreamingChange,
  registerStopHandle,
  embedded = false,
  readOnly = false,
  chatOnly = false,
  extraSendBody,
  composerAIAssist = false,
  hideBubbleActions = false,
  hideComposerExtras = false,
  composerRows,
  tts = false,
  ttsVoice,
}: Omit<V2ChatThreadProps, 'adapter'>): React.ReactElement {
  const qc = useQueryClient();
  const adapter = useChatAdapter();
  // TTS add-on (triple gate): the `tts` prop must be on AND the adapter must implement the optional
  // `speak` capability AND — when the adapter also implements the `speakConfig` policy probe — the host
  // must report `enabled` (i.e. its speech engine/key is actually available). A host without the probe
  // keeps the two-part gate (back-compat). The probe result is cached per adapter scope (dev-chrome idiom).
  const wantTts = tts && !!adapter.speak;
  const ttsConfigQ = useQuery<boolean>({
    queryKey: ['chat-ui', 'tts-config', adapterScopeId(adapter)],
    enabled: wantTts && !!adapter.speakConfig,
    staleTime: Infinity,
    retry: 0,
    queryFn: async () => {
      try { return (await adapter.speakConfig!()).enabled === true; }
      catch { return false; }   // an unreachable/failing probe hides the affordance, never breaks the thread
    },
  });
  const ttsReady = wantTts && (adapter.speakConfig ? ttsConfigQ.data === true : true);
  const speakFn = ttsReady
    ? (text: string, opts: { messageId: number; signal?: AbortSignal }) =>
        adapter.speak!(text, { chatId, messageId: opts.messageId, signal: opts.signal, voice: ttsVoice })
    : undefined;

  // Karsten 2026-06-01 (v1.615) — env-gate for dev-only chrome, now behind
  // adapter.devChrome() (W2 #1; the aisolver impl keeps the ['version']
  // query + wire fetch). The flag gates ToolUseChip rendering + the
  // DebugTraceBlock collapsible. Defaults to false (prod posture) until the
  // query resolves — and when the adapter has no devChrome slot at all — so
  // a brief cold-load on prod cannot leak debug affordances.
  // W4 (W2-audit finding 3): the key is scoped per adapter INSTANCE so a
  // second adapter on the page (W6 mock-harness prop override) can never
  // read a cached answer that belongs to a different adapter.
  const devChromeQ = useQuery<boolean>({
    queryKey: ['chat-ui', 'dev-chrome', adapterScopeId(adapter)],
    queryFn: () => (adapter.devChrome ? adapter.devChrome() : Promise.resolve(false)),
    staleTime: Infinity,
  });
  const isDevEnv = devChromeQ.data === true;

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composerBridgeRef = useRef<ComposerBridge | null>(null);

  const { messagesQ, olderPages, hasMore, loadingOlder, loadOlder } = useChatMessages(chatId, { currentUserId: currentUser.id, onAgentArtifact });
  const { jobPills, orchJobPills } = useChatJobs(chatId, messagesQ.data?.messages);

  const [replyingTo, setReplyingTo] = useState<ReplyableMessage | null>(null);
  useEffect(() => { setReplyingTo(null); }, [chatId]);

  const toggleReaction = async (messageId: number, emoji: ReactionEmoji): Promise<void> => {
    try {
      const reactions = await adapter.react(messageId, emoji);
      qc.setQueryData<MessagesResponse>(['chat', chatId, 'messages'], (old) => {
        if (!old) return old;
        return {
          ...old,
          messages: old.messages.map((m) =>
            m.id === messageId ? { ...m, reactions } : m,
          ),
        };
      });
    } catch { /* network noise */ }
  };

  const { sendMessage, stop, isStreaming, isCompressing, streamingText, streamingTools, streamingSkills, streamingSender, streamError, pendingUserBody } = useChatStream(chatId, { currentUserId: currentUser.id, messagesData: messagesQ.data, scrollRef, bridge: composerBridgeRef, replyingTo, setReplyingTo, extraSendBody, onIsStreamingChange });

  // Expose stop to parent surfaces that show a header Stop button.
  useEffect(() => {
    if (!registerStopHandle) return;
    registerStopHandle(stop);
    return () => registerStopHandle(null);
    // stop is stable enough — abortRef is a ref, no need to track.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerStopHandle]);

  const messages = [...olderPages, ...(messagesQ.data?.messages ?? [])];

  // ── Render ────────────────────────────────────────────────────────
  const scrollPad = embedded ? 'p-3' : 'p-4';
  // Karsten 2026-06-03 — light-grey background (bg-bg-2) for both the
  // main chat AND the dashboard embedded chat cell so white/bg-surface
  // agent bubbles read as distinct cards in either surface.
  return (
    <div className="flex h-full min-h-0 flex-col bg-bg-2">
      <div
        ref={scrollRef}
        className={`flex-1 min-h-0 overflow-y-auto ${scrollPad} flex flex-col gap-2`}
      >
        {hasMore && messages.length > 0 && (
          <button
            onClick={() => void loadOlder()}
            disabled={loadingOlder}
            className="self-center rounded-full border border-line bg-surface px-4 py-1.5 text-[12px] text-ink-soft hover:bg-bg-2 disabled:opacity-50"
          >
            {loadingOlder ? 'Loading…' : 'Load older'}
          </button>
        )}
        {messagesQ.isLoading && (
          <div className="self-center px-6 py-6 text-[12.5px] text-ink-mute">Loading history…</div>
        )}
        {(chatOnly
          // VISUAL filter only — drop progress/marker + membership rows from the
          // RENDER. The underlying messagesQ data is untouched (1:1 chat shows them).
          ? messages.filter((m) => m.kind !== 'system_progress' && m.kind !== 'system')
          : messages
        ).map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            chatOnly={chatOnly}
            embedded={embedded}
            currentUserId={currentUser.id}
            currentUserName={currentUser.name ?? currentUser.email ?? `User #${currentUser.id}`}
            chatId={chatId}
            navigate={navigate}
            onOpenArtifact={onOpenArtifact}
            onSpeak={speakFn}
            onReply={(target) => {
              setReplyingTo(target);
              // Karsten 2026-06-02 — focus the composer after the
              // reply preview mounts so the user can immediately
              // type their reply without an extra click. Microtask
              // delay so React has time to commit the preview row.
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
            onReactionToggle={toggleReaction}
            isDevEnv={isDevEnv}
            hideBubbleActions={hideBubbleActions}
          />
        ))}
        {pendingUserBody && (
          <div className={`flex flex-col gap-1 self-end ${extractPreviewableUrls(pendingUserBody).length > 0 ? 'max-w-[90%] md:max-w-[min(75%,520px)]' : 'max-w-[90%] md:max-w-[75%]'}`}>
            <div className="min-w-0 max-w-full overflow-hidden break-words rounded-xl px-3.5 py-2 text-[15px] leading-snug bg-accent text-white opacity-90">
              <div className="whitespace-pre-wrap">{pendingUserBody}</div>
            </div>
          </div>
        )}
        {/* Stage 3 commit #4 — chip rendering.
            In dev: show ALL tool chips (debugging view).
            In prod: show ONLY user-facing slow tools (the 4 generation
              tools that replaced start_async_task). Fast tools
              (get_my_lists, set_task_status, etc.) stay hidden so the
              chat doesn't fill with chip noise. The replaced async-task
              pill list rendered separately below the bubble; the chip
              now lives in the same self-start row as the rest of the
              streaming UI for a tighter visual. */}
        {/* v3 P4 — green skill-activation bars (dev only). Shows which skills are
            active this turn: auto-loaded + explicitly-loaded gated skills, plus the
            always-on system skills (lighter green). Debugging aid for the gating work. */}
        {!chatOnly && isDevEnv && isStreaming && streamingSkills.length > 0 && (
          <div className="flex flex-wrap gap-1.5 self-start max-w-[90%] md:max-w-[75%]">
            {streamingSkills.map((s) => (
              <span
                key={`${s.kind}-${s.name}`}
                title={s.kind === 'system' ? 'always-on system skill' : 'activated skill'}
                className="inline-flex items-center gap-1 rounded-full border border-ok-soft bg-ok-soft px-2 py-0.5 text-[11px] font-medium text-accent-done"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${s.kind === 'system' ? 'bg-accent-done/70' : 'bg-accent-done'}`} />
                {s.name}
              </span>
            ))}
          </div>
        )}
        {!chatOnly && isStreaming && streamingTools.length > 0 && (() => {
          const visible = isDevEnv
            ? streamingTools
            : streamingTools.filter((t) => USER_VISIBLE_SLOW_TOOLS.has(t.name));
          if (visible.length === 0) return null;
          return (
            <div className="flex flex-wrap gap-1.5 self-start max-w-[90%] md:max-w-[75%]">
              {visible.map((t) => <ToolUseChip key={t.id} tool={t} navigate={navigate} userLabel={USER_VISIBLE_SLOW_TOOLS_LABELS[t.name]} />)}
            </div>
          );
        })()}
        {streamingText.length > 0 && (() => {
          // Karsten 2026-06-01 — split the debug-trace marker off the
          // streaming text the same way the persisted bubble does so
          // heights match between streaming + persisted, avoiding the
          // 'chat pop' when streamingText clears (v1.614).
          // On prod (v1.615) hide the trace block entirely — the
          // marker is stripped from the visible body either way so the
          // user-visible text stays consistent across envs.
          //
          // Karsten 2026-06-01 (v1.629) — DROPPED the `isStreaming &&`
          // gate. isStreaming flips false the moment the HTTP stream
          // closes (useChatStream's finally block) — but the persisted bubble
          // doesn't land in messagesQ.data until the SSE-driven refetch
          // completes, ~50–200 ms later. The old gate hid the streaming
          // bubble during that gap → the agent reply visibly disappeared
          // and reappeared. We now keep the streaming bubble mounted
          // until streamingText is cleared by the content-match /
          // id-match useEffects (in useChatStream), which only fire AFTER
          // the persisted version is in the list. The animated cursor
          // ▍ stays gated on isStreaming so it stops pulsing on close.
          const split = splitOffDebugTrace(streamingText);
          // Sender header rendered ABOVE the streaming bubble using
          // identity captured from agent_started (useChatStream). Mirrors
          // MessageBubble's persisted layout (MessageBubble.tsx) so the message
          // doesn't visually shift upward when the bubble rolls over.
          return (
            <div className={`flex flex-col gap-1 self-start ${extractPreviewableUrls(split.body).length > 0 ? 'max-w-[90%] md:max-w-[min(75%,520px)]' : 'max-w-[90%] md:max-w-[75%]'}`}>
              {streamingSender ? (
                <div className="flex items-center gap-1.5 self-start px-1">
                  <Avatar
                    user={{
                      name: streamingSender.name,
                      email: streamingSender.email ?? '',
                      avatar: streamingSender.avatar,
                    }}
                    size={18}
                  />
                  <span className="text-[11px] font-medium text-ink-soft">
                    {streamingSender.name ?? streamingSender.email ?? `User #${streamingSender.id}`}
                  </span>
                </div>
              ) : null}
              <div className="min-w-0 max-w-full overflow-hidden break-words rounded-xl px-3.5 py-2 text-[15px] leading-snug border border-line bg-surface text-ink">
                <SimpleMarkdown text={split.body} />
                {isStreaming ? (
                  <span className="ml-0.5 inline-block animate-pulse">▍</span>
                ) : null}
              </div>
              {isDevEnv && !chatOnly && split.trace ? <DebugTraceBlock trace={split.trace} /> : null}
            </div>
          );
        })()}
        {isStreaming && streamingTools.length > 0 && streamingText.length === 0 && (
          <div className="self-start px-3 py-1 text-[12px] italic text-ink-mute">Thinking…</div>
        )}
        {streamError && (
          <div className="rounded-md border border-accent-danger/30 bg-accent-danger/5 px-3 py-2 text-[12px] text-accent-danger">
            ⚠ {streamError}
          </div>
        )}
        {isCompressing && (
          <div className="self-start rounded-md border border-line bg-bg-2 px-3 py-1.5 text-[12px] text-ink-soft">
            🧩 Compressing chat… sending is paused for a moment.
          </div>
        )}
      </div>
      {/* v2.9 — background-job pill row. Sits above the composer; each
          pill is an in-flight slow_tool_* job (image / document /
          artifact / fresh-agent ask). Live-updated via the
          background_job_state WS frame; each pill has a cancel × that
          POSTs /api/v2/background-jobs/:id/cancel. */}
      {/* Orch-v4 — orchestration-job pill(s): a running multi-agent Job that
          originated in THIS chat. Links to the Job Manager detail. */}
      {!chatOnly && orchJobPills.length > 0 && (
        <div className="shrink-0 flex flex-wrap gap-1.5 border-t border-line bg-bg-2 px-3 py-1.5">
          {orchJobPills.map((j) => (
            <a
              key={j.id}
              href={`/jobs?job=${j.id}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs text-accent hover:bg-accent/20"
              title={`Job #${j.id} — open in the Job Manager`}
            >
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
              <span className="max-w-[240px] truncate">{j.title}</span>
              <span className="opacity-75">· {j.done}/{j.total} work orders</span>
            </a>
          ))}
        </div>
      )}
      {!chatOnly && jobPills.length > 0 && (
        <div className="shrink-0 flex flex-wrap gap-1.5 border-t border-line bg-bg-2 px-3 py-1.5">
          {jobPills.map((p) => (
            <BackgroundJobPill
              key={p.jobId}
              jobId={p.jobId}
              kind={p.kind}
              label={p.label}
              startedAt={p.startedAt}
              onCancelled={() => {
                void qc.invalidateQueries({ queryKey: ['chat', chatId, 'active-jobs'] });
                void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
              }}
            />
          ))}
        </div>
      )}
      {/* v2.36 (Karsten 2026-06-07) — Agent-replying pill sits above the
          composer. The composer itself stays fully usable while a
          reply streams; this pill is the visible indicator + the user's
          one-click SOFT stop.
          v2.38 — pill ✕ is the soft stop (current LLM stream only;
          background jobs the agent already spawned keep running). For
          a HARD stop that ALSO cancels in-flight image / artifact /
          document background jobs, use Actions ▾ → "Stop (hard)".
          Second-send semantics: sendMessage() calls stop() first when
          isStreaming is true, so typing + Enter interrupts the
          in-flight reply cleanly (ChatGPT pattern).
          Gated on streamingSender (set ONLY by the agent_started SSE
          frame, which fires before any text_delta): human↔human and
          human group sends stream too, but no agent_started ever
          arrives there — without this gate the pill false-flashed
          "Agent is replying…" in people-only chats on every send. */}
      {isStreaming && streamingSender && (
        <div className="shrink-0 flex items-center gap-2 border-t border-line bg-bg-2 px-3 py-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
            <span className="inline-flex h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
            {streamingSender?.name ?? 'Agent'} is replying…
          </span>
          <button
            type="button"
            onClick={stop}
            title="Stop this reply (soft stop — background jobs keep running. Use Actions ▾ → 'Stop (hard)' to cancel everything.)"
            aria-label="Stop this reply"
            className="ml-auto inline-flex h-5 w-5 items-center justify-center rounded-full border border-line text-ink-mute transition-colors hover:border-accent-danger hover:bg-accent-danger/10 hover:text-accent-danger"
          >
            ✕
          </button>
        </div>
      )}
      <MessageComposer
        chatId={chatId}
        onSubmit={sendMessage}
        bridgeRef={composerBridgeRef}
        features={{ attach: !hideComposerExtras, emoji: !hideComposerExtras, mic: true, handsFree: true, aiAssist: composerAIAssist, mentions: true }}
        isBusy={isStreaming}
        isBlocked={isCompressing}
        readOnly={readOnly}
        embedded={embedded}
        composerRows={composerRows}
        replyingTo={replyingTo}
        onCancelReply={() => setReplyingTo(null)}
        inputRef={inputRef}
        currentUserId={currentUser.id}
        settings={currentUser.settings}
        warmCacheAgentUserId={warmCacheAgentUserId}
      />
    </div>
  );
}
