/**
 * MessageActions — fresh v2 chat-bubble side actions.
 *
 * Exports:
 *   • ReplyButton          → handoff-arrow icon, hover-reveal, calls
 *                            onReply(message) to stage a reply target
 *                            on the parent ChatThread state.
 *   • ReactionButton       → smile-icon, hover-reveal, opens a small
 *                            emoji popover; clicking an emoji POSTs to
 *                            /api/v2/chats/messages/:id/reactions and
 *                            patches the react-query cache in place.
 *   • ReplyQuoteBubble     → renders at the TOP of a bubble whose
 *                            row.reply_to is set. Click scrolls to
 *                            the parent + flashes its ring.
 *   • ReactionsRow         → renders BELOW the bubble body when the
 *                            row has any reactions. Each chip is a
 *                            (emoji + count) button that toggles the
 *                            caller's own reaction on that emoji.
 *   • ReplyDraftPreview    → renders ABOVE the composer when the user
 *                            has staged a reply target. Shows the
 *                            quoted preview + a Cancel × pill.
 *
 * All five are deliberately self-contained — no v1 imports. The shape
 * of the parent message is described by ReplyableMessage so V2ChatPage
 * can use its own ChatMessage interface without dragging this file
 * into a wider type graph.
 *
 * Reactions endpoint contract (POST /api/v2/chats/messages/:id/reactions):
 *   request:  { emoji: '👍' | '❤️' | '😢' | '😮' | '😂' | '🙏' }
 *   response: { ok: true, reactions: [{ emoji, user_id, user_name }] }
 *   server semantics: one emoji per (message, user); same-emoji POST
 *   toggles off; different-emoji POST replaces.
 */
import React, { useRef, useState } from 'react';
import { Icon } from '../primitives/Icon.js';

export const REACTION_EMOJIS = ['👍', '❤️', '😢', '😮', '😂', '🙏'] as const;
export type ReactionEmoji = typeof REACTION_EMOJIS[number];

export interface ReplyableMessage {
  id: number;
  sender_id: number;
  sender_name?: string | null;
  body: string | null;
  image_filename?: string | null;
  artifact_id?: number | null;
}

export interface ReactionEntry {
  emoji: string;
  user_id: number;
  user_name: string | null;
}

// ────────────────────────────────────────────────────────────────────
// ReplyButton
// ────────────────────────────────────────────────────────────────────

export function ReplyButton({
  message, onReply,
}: {
  message: ReplyableMessage;
  onReply: (m: ReplyableMessage) => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={() => onReply(message)}
      title="Reply"
      aria-label="Reply to this message"
      className="invisible group-hover/msg:visible flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-mute shadow-sm transition-colors hover:border-accent hover:text-accent"
    >
      <Icon name="handoff" size={12} />
    </button>
  );
}

// ────────────────────────────────────────────────────────────────────
// CopyButton — hover-reveal clipboard icon next to ReplyButton
// ────────────────────────────────────────────────────────────────────

/**
 * Copies the bubble's text body to the clipboard. Karsten 2026-06-02 —
 * paired with ReplyButton + ReactionButton as the third bubble-side
 * action. Briefly swaps to a check glyph for 1.2s as user feedback.
 *
 * Reads `body` only — images / artifacts / generated images aren't
 * text-copyable through this affordance (users can right-click the
 * image to save, etc.).
 */
export function CopyButton({
  body,
}: {
  body: string | null | undefined;
}): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const doCopy = async (): Promise<void> => {
    const text = (body ?? '').trim();
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        // Fallback for older browsers / non-secure contexts. document.execCommand
        // is deprecated but works as a last resort.
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } finally { document.body.removeChild(ta); }
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard denied — silently no-op */
    }
  };
  return (
    <button
      type="button"
      onClick={() => void doCopy()}
      title={copied ? 'Copied!' : 'Copy message'}
      aria-label="Copy message text"
      className="invisible group-hover/msg:visible flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-mute shadow-sm transition-colors hover:border-accent hover:text-accent"
    >
      <Icon name={copied ? 'check' : 'copy'} size={12} />
    </button>
  );
}

// ────────────────────────────────────────────────────────────────────
// PlayButton — hover-reveal ▶ that speaks an assistant message (TTS add-on)
// ────────────────────────────────────────────────────────────────────

/** One message plays at a time: starting a new playback stops the previous one. */
let currentPlayer: { audio: HTMLAudioElement; url: string; stop: () => void } | null = null;
/** Per-message audio cache — assistant bodies are immutable once persisted, so replaying a message
 *  re-uses bytes and makes no second host call. */
const speakCache = new Map<number, Blob>();

function stopCurrentPlayer(): void {
  if (currentPlayer) { const c = currentPlayer; currentPlayer = null; c.stop(); }
}

/**
 * Hover-reveal play/stop toggle for assistant bubbles (same cluster style as Copy/Reply/Reaction).
 * States: idle (▶) → loading (pulsing ▶ while the host resolves audio) → playing (⏸ = stop).
 * The host resolves speech through the adapter's optional `speak` capability; a failure resets to
 * idle silently (the reactions network-noise idiom) with a tooltip note.
 */
export function PlayButton({
  text, messageId, speak,
}: {
  text: string | null | undefined;
  messageId: number;
  speak: (text: string, opts: { messageId: number; signal?: AbortSignal }) => Promise<Blob>;
}): React.ReactElement {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [failed, setFailed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const stop = (): void => {
    abortRef.current?.abort();
    abortRef.current = null;
    stopCurrentPlayer();
    setState('idle');
  };

  const doPlay = async (): Promise<void> => {
    if (state !== 'idle') { stop(); return; }   // toggle: loading/playing → stop
    const body = (text ?? '').trim();
    if (!body) return;
    setFailed(false);
    stopCurrentPlayer();                         // stop any other message's playback
    let blob = speakCache.get(messageId);
    if (!blob) {
      setState('loading');
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        blob = await speak(body, { messageId, signal: ac.signal });
        speakCache.set(messageId, blob);
      } catch {
        if (!ac.signal.aborted) setFailed(true); // aborts resolve silently
        setState('idle');
        return;
      } finally {
        if (abortRef.current === ac) abortRef.current = null;
      }
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    const cleanup = (): void => { audio.pause(); URL.revokeObjectURL(url); };
    currentPlayer = { audio, url, stop: () => { cleanup(); } };
    audio.onended = () => { if (currentPlayer?.audio === audio) currentPlayer = null; URL.revokeObjectURL(url); setState('idle'); };
    audio.onerror = () => { if (currentPlayer?.audio === audio) currentPlayer = null; URL.revokeObjectURL(url); setFailed(true); setState('idle'); };
    try {
      await audio.play();
      setState('playing');
    } catch {
      cleanup(); currentPlayer = null; setFailed(true); setState('idle');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void doPlay()}
      title={failed ? 'Speech unavailable' : state === 'idle' ? 'Speak message' : 'Stop'}
      aria-label={state === 'idle' ? 'Speak message aloud' : 'Stop speech'}
      className={
        'invisible group-hover/msg:visible flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-mute shadow-sm transition-colors hover:border-accent hover:text-accent' +
        (state === 'loading' ? ' animate-pulse' : '') +
        (state === 'playing' ? ' !visible border-accent text-accent' : '')
      }
    >
      <Icon name={state === 'playing' ? 'pause' : 'play'} size={12} />
    </button>
  );
}

// ────────────────────────────────────────────────────────────────────
// ReactionButton — hover-reveal smile icon → 6-emoji tray
// ────────────────────────────────────────────────────────────────────

export function ReactionButton({
  messageId, alignTrayRight, onToggle,
}: {
  messageId: number;
  /** When true, anchor the popover at the right edge (sent-by-me
   *  bubbles); false anchors at the left (received bubbles). */
  alignTrayRight: boolean;
  onToggle: (messageId: number, emoji: ReactionEmoji) => Promise<void> | void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const pick = async (e: ReactionEmoji): Promise<void> => {
    setOpen(false);
    await onToggle(messageId, e);
  };
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="React"
        aria-label="React to this message"
        className="invisible group-hover/msg:visible flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-ink-mute shadow-sm transition-colors hover:border-accent hover:text-accent"
      >
        <Icon name="smile" size={13} />
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            className={
              'absolute z-50 mb-1 flex gap-0.5 rounded-full border border-line bg-surface px-1.5 py-1 shadow-pop ' +
              (alignTrayRight ? 'right-0' : 'left-0') + ' bottom-full'
            }
            onClick={(e) => e.stopPropagation()}
          >
            {REACTION_EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => { void pick(e); }}
                className="rounded-full px-1 py-0.5 text-base transition-transform hover:scale-125 hover:bg-accent-soft"
              >
                {e}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// ReplyQuoteBubble — top-of-bubble inline quote
// ────────────────────────────────────────────────────────────────────

export interface ReplyTargetPreview {
  id: number;
  sender_name: string | null;
  body_preview: string | null;
  has_image: boolean;
  has_video: boolean;
  /** Optional — the v1 messages SELECT doesn't ship this flag yet;
   *  the quote bubble falls back to body_preview when both this and
   *  has_image / has_video are false. */
  has_artifact?: boolean;
}

export function ReplyQuoteBubble({
  replyTo, mine,
}: {
  replyTo: ReplyTargetPreview;
  /** True when the OUTER bubble is sent by the caller (mine), so the
   *  quote uses white-on-accent tones; false otherwise. */
  mine: boolean;
}): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const previewText = (replyTo.body_preview ?? '').trim();
  const hasOverflow = previewText.length > 120;
  const previewBody = replyTo.has_image
    ? '📷 Image'
    : replyTo.has_video
      ? '🎬 Video'
      : replyTo.has_artifact
        ? '📎 Artifact'
        : previewText || '(empty message)';

  const onScrollToParent = (): void => {
    const el = document.getElementById(`v2-chat-msg-${replyTo.id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('ring-2', 'ring-accent');
    setTimeout(() => el.classList.remove('ring-2', 'ring-accent'), 1500);
  };

  return (
    <div
      onClick={onScrollToParent}
      className={
        'mb-1 block cursor-pointer rounded-md px-2 py-1 text-left ' +
        (mine ? 'bg-white/15 hover:bg-white/25' : 'bg-accent-soft hover:bg-accent-soft/80')
      }
      style={{
        borderLeft: mine
          ? '3px solid rgba(255,255,255,0.7)'
          : '3px solid var(--color-accent)',
      }}
    >
      <div className={'text-[10px] font-semibold ' + (mine ? 'text-white' : 'text-accent-ink')}>
        {replyTo.sender_name ?? 'Unknown'}
      </div>
      <div
        className={
          (expanded ? 'whitespace-pre-wrap ' : 'line-clamp-2 ') +
          'text-[11px] ' +
          (mine ? 'text-white/90' : 'text-ink-soft')
        }
      >
        {previewBody}
      </div>
      {hasOverflow ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded((x) => !x); }}
          className={
            'mt-0.5 text-[10px] font-medium underline-offset-2 hover:underline ' +
            (mine ? 'text-white/80' : 'text-accent')
          }
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// ReactionsRow — grouped chip strip below the bubble body
// ────────────────────────────────────────────────────────────────────

export function ReactionsRow({
  messageId, reactions, currentUserId, onToggle,
}: {
  messageId: number;
  reactions: ReactionEntry[];
  currentUserId: number;
  onToggle: (messageId: number, emoji: ReactionEmoji) => Promise<void> | void;
}): React.ReactElement | null {
  if (!reactions.length) return null;
  // Group by emoji preserving insertion order.
  const grouped: Array<{ emoji: string; users: ReactionEntry[] }> = [];
  for (const r of reactions) {
    const g = grouped.find((x) => x.emoji === r.emoji);
    if (g) g.users.push(r);
    else grouped.push({ emoji: r.emoji, users: [r] });
  }
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {grouped.map((g) => {
        const mine = g.users.some((u) => u.user_id === currentUserId);
        const title = g.users
          .map((u) => u.user_name ?? `User #${u.user_id}`)
          .join(', ');
        return (
          <button
            key={g.emoji}
            type="button"
            onClick={() => { void onToggle(messageId, g.emoji as ReactionEmoji); }}
            title={title}
            className={
              'flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] transition-colors ' +
              (mine
                ? 'border-accent bg-accent-soft text-accent-ink'
                : 'border-line bg-surface text-ink-mute hover:border-line-strong')
            }
          >
            <span>{g.emoji}</span>
            {g.users.length > 1 ? (
              <span className="text-[10px]">{g.users.length}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// ReplyDraftPreview — sits above the composer
// ────────────────────────────────────────────────────────────────────

export function ReplyDraftPreview({
  target, onCancel,
}: {
  target: ReplyableMessage;
  onCancel: () => void;
}): React.ReactElement {
  const previewBody = target.image_filename
    ? '📷 Image'
    : target.artifact_id
      ? '📎 Artifact'
      : (target.body ?? '').trim() || '(empty message)';
  return (
    <div className="flex items-start gap-2 border-t border-line bg-bg-2 px-3 py-2">
      <div
        className="min-w-0 flex-1 rounded-md bg-surface px-2 py-1"
        style={{ borderLeft: '3px solid var(--color-accent)' }}
      >
        <div className="text-[10px] font-semibold text-accent-ink">
          Replying to {target.sender_name ?? 'Unknown'}
        </div>
        <div className="line-clamp-2 text-[11px] text-ink-soft">
          {previewBody}
        </div>
      </div>
      <button
        type="button"
        onClick={onCancel}
        title="Cancel reply"
        aria-label="Cancel reply"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-mute hover:border-accent hover:text-accent"
      >
        <Icon name="x" size={11} />
      </button>
    </div>
  );
}
