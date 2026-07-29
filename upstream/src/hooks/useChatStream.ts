import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChatTurnHandle } from '../protocol/index.js';
import { type StreamingToolUse, parseArtifactRef } from '../components/bubbleHelpers.js';
import type { MessagesResponse } from './useChatMessages.js';
import type { ReplyableMessage } from '../components/MessageActions.js';
import type { ComposerBridge } from '../components/MessageComposer.js';
import { useChatAdapter } from '../context.js';
import { registerProgrammaticChatSend } from '../programmaticSend.js';

// v3 P4 (2026-06-19) — skills active for the current turn, from the
// `skills_active` SSE frame. Rendered as green skill-activation bars (dev only)
// so testers can see which skills loaded (auto + explicit) + the always-on
// system skills, mirroring the dev-only tool chips.
export interface StreamingSkill {
  name: string;
  kind: 'skill' | 'system';
}

export function useChatStream(
  chatId: number,
  opts: {
    currentUserId: number;
    messagesData: MessagesResponse | undefined;
    scrollRef: React.RefObject<HTMLDivElement | null>;
    bridge: React.RefObject<ComposerBridge | null>;
    replyingTo: ReplyableMessage | null;
    setReplyingTo: React.Dispatch<React.SetStateAction<ReplyableMessage | null>>;
    extraSendBody?: () => Record<string, unknown>;
    onIsStreamingChange?: (busy: boolean) => void;
  },
) {
  const {
    currentUserId, messagesData, scrollRef, bridge,
    replyingTo, setReplyingTo, extraSendBody, onIsStreamingChange,
  } = opts;
  const qc = useQueryClient();
  const adapter = useChatAdapter();

  const [pendingUserBody, setPendingUserBody] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [pendingAgentMessageId, setPendingAgentMessageId] = useState<number | null>(null);
  const [streamingTools, setStreamingTools] = useState<StreamingToolUse[]>([]);
  const [streamingSkills, setStreamingSkills] = useState<StreamingSkill[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  // Karsten 2026-06-01 — Agent identity for the streaming bubble's header
  // (avatar + name). Captured from the `agent_started` turn event so the
  // header renders before the bubble appears, matching the persisted-
  // MessageBubble layout and avoiding the upward jump when the message
  // rolls over from streaming to persisted.
  const [streamingSender, setStreamingSender] = useState<{
    id: number; name: string | null; email: string | null; avatar: string | null;
  } | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  // Compression-handoff gate. True while a compression handoff runs on THIS
  // chat — drives the "Compressing chat…" pill + composer disable so the user
  // can't pile a message onto an in-flight summary (the send route 409s
  // mid-compression by design). Set by the ambient compression events (below)
  // and, as a fallback for a missed/cross-process start event, by a
  // 'compressing' send rejection.
  const [isCompressing, setIsCompressing] = useState(false);
  const handleRef = useRef<ChatTurnHandle | null>(null);
  useEffect(() => {
    onIsStreamingChange?.(isStreaming);
  }, [isStreaming, onIsStreamingChange]);

  // Compression handoff pill + composer block. The adapter's ambient bus
  // carries the compression_started/_completed/_failed lifecycle (aisolver:
  // the useLiveEvents window re-dispatch, wrapped by the adapter per W2 #24);
  // we flip isCompressing for THIS chat so the pill shows and the composer
  // disables while a handoff runs. (V1 ChatPage had this; the V2 rebuild
  // never wired it — agents/users could send into a compressing chat and
  // hit a raw 409.) The 'compressing' rejection path also sets it as a fallback.
  useEffect(() => {
    setIsCompressing(false); // reset on chat switch
    const unsubs = [
      adapter.ambient.subscribe('compression_started', (e) => {
        if (e.chat_id === chatId) setIsCompressing(true);
      }),
      adapter.ambient.subscribe('compression_completed', (e) => {
        if (e.chat_id === chatId) setIsCompressing(false);
      }),
      adapter.ambient.subscribe('compression_failed', (e) => {
        if (e.chat_id === chatId) setIsCompressing(false);
      }),
    ];
    return () => { unsubs.forEach((u) => u()); };
  }, [chatId, adapter]);

  // Karsten 2026-05-31 — when the user hits Enter, the optimistic
  // pendingUserBody bubble lands at the bottom of the scroll area. The
  // effect deps used to only include messagesQ.data + streamingText,
  // so pressing Enter pre-stream didn't refire the scroll and the new
  // bubble appeared *under* the composer. Adding pendingUserBody +
  // pills + streamingTools.length covers every state that can grow the
  // scroll height on send.
  // Karsten 2026-05-31 — useLayoutEffect (not useEffect) so the
  // scrollTop assignment lands BEFORE paint. With useEffect the
  // browser would paint once at the old scrollTop (content visibly
  // shifted up off-screen) and again at the new scrollTop (snapped
  // back down) — the second half of the scroll-jump symptom.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messagesData, streamingText, pendingUserBody, streamingTools.length, streamingSkills.length]);

  const sendMessage = async (override?: string): Promise<void> => {
    const body = (override ?? bridge.current?.getDraft() ?? '').trim();
    if (!body) return;
    // Block sends while a compression handoff is running on this chat — the
    // server would 409 anyway; this keeps the user's text in the box and the
    // pill visible instead of bouncing them. Covers Enter-to-send too.
    if (isCompressing) return;
    // v2.36 (Karsten 2026-06-07) — sending while a reply is streaming
    // interrupts the in-flight stream cleanly (ChatGPT pattern). We
    // abort the active turn, then let React settle one tick before
    // kicking off the new turn so the previous turn's finally{}
    // (which flips isStreaming → false + clears refs) has run.
    if (isStreaming) {
      stop();
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    bridge.current?.setDraft('');
    bridge.current?.closeMentionPopup();
    setStreamError(null);
    setStreamingText('');
    setStreamingTools([]);
    setStreamingSkills([]);
    setStreamingSender(null);
    setPendingUserBody(body);
    setIsStreaming(true);

    const replyTargetId = replyingTo?.id ?? null;
    setReplyingTo(null);
    const handle = adapter.sendTurn(chatId, body, {
      replyToMessageId: replyTargetId,
      extraBody: extraSendBody ? extraSendBody() : undefined,
    });
    handleRef.current = handle;

    try {
      // The turn's lifecycle arrives as adapter events (the SSE transport
      // lives in the aisolver adapter now — W2 #15); this hook stays the
      // event CONSUMER. Exactly one terminal event resolves the send
      // (protocol TERMINAL CLAUSE); unknown kinds fall through (D5).
      let assembled = '';
      await new Promise<void>((resolve) => {
        const unsub = handle.events.subscribe((evt) => {
          const finish = (): void => { unsub(); resolve(); };
          switch (evt.kind) {
            case 'rejected': {
              const rej = evt.rejection;
              setIsStreaming(false);
              if (rej.kind === 'compressing') {
                // Compression handoff in flight (the send route's
                // chat_compressing gate). Show the compressing pill + block
                // instead of a raw error, restore the user's text so it isn't
                // lost, and auto-clear after retryAfter so the pill can't
                // wedge if the completed event is missed.
                setIsCompressing(true);
                bridge.current?.setDraft(body);
                setPendingUserBody(null);
                window.setTimeout(() => setIsCompressing(false), rej.retryAfter * 1000);
              } else if (rej.kind === 'rate_limited') {
                // Human-readable errors instead of a raw "HTTP 429" (user-41
                // incident): the daily house-key cap + the BP/email turn
                // limits all arrive as this rejection. Keep the user's text
                // so nothing is lost.
                bridge.current?.setDraft(body);
                setPendingUserBody(null);
                if (rej.code === 'rate_limited') {
                  const cap = typeof rej.capCents === 'number' ? ` ($${(rej.capCents / 100).toFixed(2)}/day)` : '';
                  setStreamError(`You've reached your daily AI spend limit${cap}. It frees up as usage older than 24 hours rolls off — or add your own model API key in Settings → AI to remove the cap.`);
                } else {
                  setStreamError(rej.detail ?? 'Rate limit reached — please try again later.');
                }
              } else {
                setStreamError(rej.detail ?? `HTTP ${rej.status}`);
              }
              finish();
              break;
            }
            case 'no_responder':
              // Send accepted, no agent answers this turn (human↔human,
              // routed-to-nobody, persona dispatcher-owned, …) — end the busy
              // state silently; the finally-invalidate below refetches the
              // persisted user message.
              finish();
              break;
            case 'transport_error':
              if (!evt.aborted) setStreamError(evt.detail);
              setStreamingText('');
              setPendingUserBody(null);
              setPendingAgentMessageId(null);
              finish();
              break;
            case 'agent_started':
              // Header data for the streaming bubble — emitted by the server
              // BEFORE any text_delta so the header renders alongside an
              // empty bubble (matching the persisted MessageBubble layout).
              setStreamingSender({
                id: typeof evt.sender_id === 'number' ? evt.sender_id : 0,
                name: typeof evt.sender_name === 'string' ? evt.sender_name : null,
                email: typeof evt.sender_email === 'string' ? evt.sender_email : null,
                avatar: typeof evt.sender_avatar === 'string' ? evt.sender_avatar : null,
              });
              break;
            case 'text_delta':
              assembled += evt.text;
              setStreamingText(assembled);
              break;
            case 'stream_reset':
              // Model-fallback re-run restarts the generation from zero —
              // clear the bubble so attempts don't concatenate (W2.9/#7).
              assembled = '';
              setStreamingText('');
              break;
            case 'skills_active':
              // v3 P4 — green skill-activation bars (dev). Replace (not
              // append): one emit per turn carries the full active set.
              if (Array.isArray(evt.skills)) setStreamingSkills(evt.skills as StreamingSkill[]);
              break;
            case 'tool_use_start':
              setStreamingTools((prev) => [
                ...prev,
                { id: evt.id ?? `t-${prev.length}`, name: evt.name, status: 'running', resultPreview: null, artifact: null },
              ]);
              break;
            case 'tool_use_complete':
              // Wait for tool_result for status.
              break;
            case 'tool_result': {
              const outputStr = typeof evt.output === 'string'
                ? evt.output
                : JSON.stringify(evt.output);
              const isErr = /"error"\s*:\s*"[^"]*"/.test(outputStr) && !/"error"\s*:\s*null/.test(outputStr);
              const artifact = parseArtifactRef(outputStr);
              setStreamingTools((prev) => prev.map((t) =>
                t.id === evt.tool_use_id
                  ? { ...t, status: isErr ? 'error' : 'done', resultPreview: outputStr.slice(0, 200), artifact }
                  : t,
              ));
              break;
            }
            case 'agent_done':
              if (typeof evt.message_id === 'number') {
                setPendingAgentMessageId(evt.message_id);
              }
              void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
              finish();
              break;
            case 'error':
              setStreamError(evt.detail ?? 'streaming error');
              finish();
              break;
            default:
              // D5 — unknown turn-event kinds MUST be ignored.
              break;
          }
        });
      });
    } finally {
      setIsStreaming(false);
      setStreamingTools([]);
      setStreamingSkills([]);
      handleRef.current = null;
      // Karsten 2026-06-02 — invalidate the messages query after every
      // send. For AGENT chats the agent_done event already did this
      // (the agent_done branch above), so this is idempotent (React
      // Query dedupes). For
      // HUMAN↔HUMAN direct chats there is NO agent_done frame and the
      // server's emitChatMessage deliberately excludes the sender from
      // the WS fan-out (chatMessageEmitter.ts:170-172) — meaning the
      // sender never received a chat_message event for their OWN send,
      // and the messages query never re-fetched. Symptom: user replied,
      // their reply (and its reply_to quote bubble) didn't appear in the
      // thread until a full page reload. One client-side invalidate
      // here fixes the human-chat case without touching the backend
      // fan-out (which would create echo concerns elsewhere).
      void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
    }
  };

  useEffect(() => {
    if (pendingAgentMessageId === null) return;
    const ids = messagesData?.messages.map((m) => m.id) ?? [];
    if (ids.includes(pendingAgentMessageId)) {
      setPendingUserBody(null);
      setStreamingText('');
      setPendingAgentMessageId(null);
    }
  }, [messagesData, pendingAgentMessageId]);

  // Karsten 2026-05-31 — agent-bubble flicker fix (v1.612). The
  // mirror-image of the pendingUserBody fix below, but for the AGENT
  // side. The backend INSERTs the agent's chat_message AND broadcasts
  // a `chat_message` SSE BEFORE the `agent_done` HTTP event arrives.
  // Order on the client:
  //   T1: chat_message SSE → useLiveEvents invalidates → messagesQ
  //       refetches → messagesQ.data now contains the agent msg
  //   T2: agent_done HTTP event arrives → setPendingAgentMessageId
  //   T3: the id-based useEffect (below) sees match → clears
  //       streamingText
  // Between T1 and T3 the persisted agent msg + streamingText bubble
  // both render — duplicate. With useLayoutEffect on id-match the
  // duplicate gets cleared before paint AFTER T3, but the T1 paint
  // already showed the duplicate. The id-based effect can't fire at
  // T1 because pendingAgentMessageId isn't set yet. Content-match
  // catches it at T1 directly — the moment messagesQ contains a
  // non-self message whose body matches streamingText, we clear.
  useLayoutEffect(() => {
    if (!streamingText) return;
    const msgs = messagesData?.messages;
    if (!msgs || msgs.length === 0) return;
    for (let i = msgs.length - 1; i >= Math.max(0, msgs.length - 3); i--) {
      const m = msgs[i];
      if (m.sender_id !== currentUserId && m.body === streamingText) {
        setStreamingText('');
        return;
      }
    }
  }, [messagesData, streamingText, currentUserId]);

  // Karsten 2026-05-31 — scroll-jump fix (v1.610). The user's persisted
  // chat_message lands in messagesQ BEFORE the agent reply finishes
  // streaming (backend INSERTs user msg first, then streams the
  // assistant reply). For the seconds in between, both render: the
  // persisted user msg in the messages list AND the pendingUserBody
  // optimistic bubble — duplicate bubbles. The scroll-to-bottom
  // effect then pins to the new (taller) scrollHeight, which from
  // the user's POV looks like the chat "jumped up" to the persisted
  // bubble before snapping down. Clearing pendingUserBody the moment
  // its persisted twin lands eliminates the duplicate frame.
  //
  // Content-match (sender + body) instead of an id-based wait —
  // pendingUserBody is set BEFORE the POST returns so we don't have
  // the persisted id yet, and v2 doesn't expose user_message_id
  // until agent_done at the END of streaming.
  //
  // useLayoutEffect (not useEffect) so the clear is committed
  // synchronously before paint — useEffect would let the duplicate
  // bubble flash visible for one paint frame (~16ms) which is
  // exactly the "jump up then back down" Karsten reported.
  useLayoutEffect(() => {
    if (!pendingUserBody) return;
    const msgs = messagesData?.messages;
    if (!msgs || msgs.length === 0) return;
    // Walk the tail — the new persisted msg lands at the end. Bound
    // the lookback to the last 3 in case the bubble lingers through
    // a couple of SSE invalidations.
    for (let i = msgs.length - 1; i >= Math.max(0, msgs.length - 3); i--) {
      const m = msgs[i];
      if (m.sender_id === currentUserId && m.body === pendingUserBody) {
        setPendingUserBody(null);
        return;
      }
    }
  }, [messagesData, pendingUserBody, currentUserId]);

  const stop = (): void => {
    if (handleRef.current) {
      try { handleRef.current.abort(); } catch { /* ignore */ }
    }
  };

  // Programmatic send (e.g. the BP "Simulate" pill): this thread registers its
  // own sendMessage on the imperative registry — so a programmatic body streams
  // + renders exactly like a typed message. The aisolver adapter keeps the
  // permanent `tw:chat-send` window shim forwarding into this registry, so BP
  // Simulate/Apply keep working unchanged until their W5 re-point (risk #4).
  useEffect(() => {
    return registerProgrammaticChatSend(chatId, (body) => { void sendMessage(body); });
  }, [chatId]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    sendMessage,
    stop,
    isStreaming,
    isCompressing,
    streamingText,
    streamingTools,
    streamingSkills,
    streamingSender,
    streamError,
    pendingUserBody,
  };
}
