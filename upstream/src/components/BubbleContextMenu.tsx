import React, { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { REACTION_EMOJIS, type ReactionEmoji } from './MessageActions.js';

// ────────────────────────────────────────────────────────────────────
// BubbleContextMenu — custom right-click menu that morphs to an
// emoji tray when React is selected. Karsten 2026-06-02.
// ────────────────────────────────────────────────────────────────────

export function BubbleContextMenu({
  x, y, mode, canCopy, onReact, onPickEmoji, onReply, onForward, onCopy, onClose,
}: {
  x: number;
  y: number;
  mode: 'main' | 'react';
  canCopy: boolean;
  onReact: () => void;
  onPickEmoji: (emoji: ReactionEmoji) => void;
  onReply: () => void;
  onForward: () => void;
  onCopy: () => void;
  onClose: () => void;
}): React.ReactElement {
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && el.closest('[data-tw-bubble-menu]')) return;
      onClose();
    };
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onEsc);
    };
  }, [onClose]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = x;
    let top = y;
    const MARGIN = 8;
    if (left + rect.width > vw - MARGIN) left = Math.max(MARGIN, vw - rect.width - MARGIN);
    if (top + rect.height > vh - MARGIN) top = Math.max(MARGIN, vh - rect.height - MARGIN);
    setPos({ left, top });
  }, [x, y, mode]);

  const menu = (
    <div
      ref={menuRef}
      data-tw-bubble-menu
      role="menu"
      className="fixed z-[200] min-w-[180px] rounded-md border border-line bg-surface py-1 shadow-pop"
      style={{ left: pos.left, top: pos.top }}
    >
      {mode === 'main' ? (
        <>
          <button
            type="button"
            onClick={onReact}
            className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm text-ink hover:bg-bg-2"
          >
            <span className="flex items-center gap-2">😊 React</span>
            <span className="text-ink-mute">›</span>
          </button>
          <button
            type="button"
            onClick={onReply}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-ink hover:bg-bg-2"
          >
            ↪ Reply
          </button>
          <button
            type="button"
            onClick={onForward}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-ink hover:bg-bg-2"
          >
            ↳ Forward
          </button>
          <button
            type="button"
            onClick={onCopy}
            disabled={!canCopy}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-ink hover:bg-bg-2 disabled:opacity-50"
          >
            📋 Copy text
          </button>
        </>
      ) : (
        // React mode — horizontal emoji strip replaces the items.
        // Same 6 emojis as the hover ReactionButton tray.
        <div className="flex items-center gap-1 px-2 py-1.5">
          {REACTION_EMOJIS.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => onPickEmoji(e)}
              className="rounded-full px-1 py-0.5 text-base transition-transform hover:scale-125 hover:bg-accent-soft"
              title={`React with ${e}`}
            >
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return createPortal(menu, document.body);
}
