// Chat composer right-click AI menu (spec 2026-06-27).
//
// Appears when the user selects text in the chat composer and right-clicks the
// selection. Offers:
//   • ✨ AI Clean — conservative grammar/typo cleanup (all chats)
//   • 🛠 Builder  — rewrite into a better agent prompt (only when showBuilder,
//                   i.e. the chat has an AI agent member; wired in Phase 2)
//
// The result REPLACES the original selection in place via
// document.execCommand('insertText') so the textarea's NATIVE undo (Ctrl-Z)
// reverts the AI edit. Never submits — clean/replace only.
//
// W2 #19 — the endpoints live behind the adapter's OPTIONAL aiAssist slot
// (risk #8: the composer hides the menu trigger when the slot is absent);
// this component maps its local clean/build + scope split onto the
// protocol's AiAssistKind.
import { useEffect, useRef, useState } from 'react';
import type { AiAssistKind } from '../protocol/index.js';
import { useChatAdapter } from '../context.js';

interface Props {
  x: number;
  y: number;
  chatId: number;
  selectedText: string;
  /** The selection range in the textarea at right-click time. */
  range: { start: number; end: number };
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  /** Builder option visible only when the chat has an agent member (Phase 2). */
  showBuilder: boolean;
  /** Whiteboard scope — when set, AI Clean posts to the scope-gated sibling
   *  route instead of the chat_members-gated chat route. */
  scope?: { type: 'project' | 'team'; id: number };
  onClose: () => void;
}

type Kind = 'clean' | 'build';

function humanError(code: string): string {
  switch (code) {
    case 'nothing_to_clean': return 'Nothing to clean.';
    case 'rate_limited': return 'AI limit reached — try again later.';
    case 'no_credits': return 'No AI credits available.';
    case 'invalid_api_key': return 'AI key invalid.';
    case 'forbidden': return "You're not a member of this chat.";
    case 'not_an_agent_chat': return 'Builder is only for chats with an agent.';
    default: return 'Couldn’t process that — try again.';
  }
}

export function ChatComposerAIMenu({ x, y, chatId, selectedText, range, textareaRef, showBuilder, scope, onClose }: Props) {
  const adapter = useChatAdapter();
  const [busy, setBusy] = useState<Kind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  // Dismiss on outside click / Escape.
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  async function apply(kind: Kind) {
    if (busy || !adapter.aiAssist) return;
    setBusy(kind);
    setError(null);
    try {
      const assistKind: AiAssistKind = kind === 'build'
        ? 'build-prompt'
        : (scope ? 'clean-whiteboard' : 'clean-chat');
      const out = await adapter.aiAssist(
        assistKind,
        selectedText,
        scope && kind === 'clean' ? { scope } : { chatId },
      );
      const el = textareaRef.current;
      if (el && typeof out === 'string' && out.length > 0) {
        // Replace the original range, preserving the native undo stack.
        el.focus();
        el.setSelectionRange(range.start, range.end);
        const ok = document.execCommand('insertText', false, out);
        if (!ok) {
          // Fallback (no native undo) for the rare browser without execCommand.
          el.setRangeText(out, range.start, range.end, 'end');
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      onClose();
    } catch (e) {
      setError(humanError((e as Error).message));
      setBusy(null);
    }
  }

  // Clamp roughly within the viewport.
  const left = Math.min(x, window.innerWidth - 200);
  const top = Math.min(y, window.innerHeight - 120);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-[300] min-w-[176px] overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-xl"
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => apply('clean')}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-ink hover:bg-bg-2 disabled:opacity-50"
      >
        <span>✨</span>
        <span className="flex-1">AI Clean</span>
        {busy === 'clean' ? <span className="animate-pulse text-ink-mute">…</span> : null}
      </button>
      {showBuilder ? (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => apply('build')}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-ink hover:bg-bg-2 disabled:opacity-50"
        >
          <span>🛠</span>
          <span className="flex-1">Builder</span>
          {busy === 'build' ? <span className="animate-pulse text-ink-mute">…</span> : null}
        </button>
      ) : null}
      {error ? <div className="px-3 py-1 text-[11px] text-accent-danger">{error}</div> : null}
    </div>
  );
}
