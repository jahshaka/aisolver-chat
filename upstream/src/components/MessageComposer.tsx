import React, { useRef, useState } from 'react';
import type { ChatUserSettings } from '../protocol/roster.js';
import { ChatComposerAIMenu } from './ChatComposerAIMenu.js';
import {
  ReplyDraftPreview,
  type ReplyableMessage,
} from './MessageActions.js';
import { useChatDrafts } from '../hooks/useChatDrafts.js';
import { useChatMentions } from '../hooks/useChatMentions.js';
import { useChatUploads } from '../hooks/useChatUploads.js';
import { useChatTranscribe } from '../hooks/useChatTranscribe.js';
import { useChatAdapter } from '../context.js';

// Latest-value bridge (the onAgentArtifactRef pattern) between the composer
// and useChatStream: the stream hook reads the current draft on no-override
// sends, writes it (immediate clear + 409/429 keep-text restore), and closes
// the mention popup on every send. The composer owns the draft/mention state
// and assigns `.current` during render; useChatStream reads via the ref.
export interface ComposerBridge {
  getDraft(): string;
  setDraft(v: string): void;
  closeMentionPopup(): void;
}

interface ComposerFeatures {
  attach: boolean;
  emoji: boolean;
  mic: boolean;
  handsFree: boolean;
  aiAssist: boolean;
  mentions: boolean;
}

interface MessageComposerProps {
  chatId: number;
  /** The chat's sendMessage (override-compatible). */
  onSubmit: (override?: string) => Promise<void>;
  /** Latest-value bridge the stream hook reads for draft + mention popup. */
  bridgeRef: React.RefObject<ComposerBridge | null>;
  features: ComposerFeatures;
  isBusy: boolean;
  isBlocked: boolean;
  readOnly: boolean;
  embedded: boolean;
  composerRows?: number;
  replyingTo: ReplyableMessage | null;
  onCancelReply: () => void;
  /** Optional — the chat page passes its own (the thread's onReply focus is
   *  the only thread-side consumer); the composer falls back to an internal
   *  ref when omitted. */
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  currentUserId: number;
  settings: ChatUserSettings | undefined;
  warmCacheAgentUserId?: number;
  /** Enter sends (default). False → Enter inserts a newline; Cmd/Ctrl-Enter submits. */
  enterCommits?: boolean;
  /** Submit button label (default 'Send'). */
  submitLabel?: string;
  /** Textarea placeholder (default the chat literal). */
  placeholder?: string;
  /** 'plain' drops the footer's border-t/bg chrome (the textarea keeps its border). */
  variant?: 'chat' | 'plain';
  /** Overrides the draft storage key (default chatId); threads to useChatDrafts. */
  draftKeyOverride?: string;
  /** Whiteboard scope for the AI-clean menu; threads to ChatComposerAIMenu. */
  aiCleanScope?: { type: 'project' | 'team'; id: number };
}

export function MessageComposer(props: MessageComposerProps): React.ReactElement {
  const {
    chatId, onSubmit, bridgeRef, features, isBusy, isBlocked, readOnly,
    embedded, composerRows, replyingTo, onCancelReply, currentUserId,
    settings, warmCacheAgentUserId,
    enterCommits = true, submitLabel = 'Send',
    placeholder = 'Type a message — Enter to send', variant = 'chat',
    draftKeyOverride, aiCleanScope,
  } = props;

  const internalInputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputRef = props.inputRef ?? internalInputRef;
  const adapter = useChatAdapter();

  // Composer AI menu (✨ AI Clean / 🛠 Builder) — opt-in via composerAIAssist.
  const [aiMenu, setAiMenu] = useState<{ x: number; y: number; range: { start: number; end: number }; text: string } | null>(null);

  // v2.102 — first-keystroke cache pre-warm. The Set tracks chats we've
  // already fired warm for in this session so we don't spam the endpoint
  // every keystroke; the backend also de-dupes via the agent_token_usage
  // freshness check (50-min window) for the cross-session case. Fire is
  // fully fire-and-forget — no await, no blocking, no UI feedback.
  const warmedChatsRef = useRef<Set<number>>(new Set());
  const maybeFireWarm = (val: string): void => {
    if (!warmCacheAgentUserId || chatId <= 0) return;
    if (warmedChatsRef.current.has(chatId)) return;
    // 2026-06-26 — fire after the user has typed (roughly) a FIRST WORD, not on
    // the very first keystroke. A completed word (whitespace after content) or
    // ~4+ characters of a longer first word is a real "composing a message"
    // signal; a single stray keystroke is not. Still once per chat per session,
    // fire-and-forget — the warm has the rest of composition time to land before
    // send.
    const firstWordTyped = /\S\s/.test(val) || val.trimStart().length >= 4;
    if (!firstWordTyped) return;
    warmedChatsRef.current.add(chatId);
    adapter.warmCache?.(warmCacheAgentUserId, chatId);
  };

  const { draft, setDraft } = useChatDrafts(draftKeyOverride ?? chatId);
  const {
    mentionQuery, setMentionQuery, mentionIdx, setMentionIdx,
    mentionResults, insertMention, chatHasAgent,
  } = useChatMentions(chatId, { currentUserId, inputRef, draft, setDraft });

  // Assign the bridge during render (latest-value ref pattern) so the stream
  // hook always reads the current draft + can clear it / close the popup.
  bridgeRef.current = {
    getDraft: () => draft,
    setDraft,
    closeMentionPopup: () => setMentionQuery(null),
  };

  // Karsten 2026-06-03 — composer-inline emoji picker. Distinct from the
  // bubble-reaction REACTION_EMOJIS set (which is the 6-emoji tray on
  // chat bubbles); this one's wider (5 rows × 10 cols of "popular"
  // glyphs) and inserts at the textarea cursor instead of toggling a
  // reaction. Mirrors `insertMention` for the cursor-insertion
  // mechanics.
  const COMPOSER_EMOJIS: readonly (readonly string[])[] = [
    ['😀','😃','😄','😁','😆','😅','😂','🤣','😊','🙂'],
    ['😍','🥰','😘','😎','🤔','🤩','😏','🙄','😬','😢'],
    ['❤️','🧡','💛','💚','💙','💜','🤎','🖤','🤍','💕'],
    ['👍','👎','👏','🙏','👋','🙌','💪','🤝','✊','✋'],
    ['🎉','🔥','✨','💯','⭐','🚀','✅','❌','⚠️','🎯'],
  ];
  const [emojiPopupOpen, setEmojiPopupOpen] = useState<boolean>(false);
  const insertEmoji = (glyph: string): void => {
    const el = inputRef.current;
    if (!el) {
      // No active textarea (rare) — fall back to appending so the click
      // still does something useful.
      setDraft((d) => d + glyph);
      return;
    }
    const cursor = el.selectionStart;
    const before = draft.slice(0, cursor);
    const after = draft.slice(cursor);
    const newDraft = before + glyph + after;
    setDraft(newDraft);
    setTimeout(() => {
      const newPos = cursor + glyph.length;
      el.setSelectionRange(newPos, newPos);
      el.focus();
    }, 0);
  };

  const { handsFree, micErrorNote, micSupported, micActive, voiceInputEnabled, sttEnabled, effectiveEngine, transcribing, recSecs, handleMicClick } = useChatTranscribe(chatId, { inputRef, draft, setDraft, sendMessage: onSubmit, settings });
  const { fileInputRef, uploading, uploadError, setUploadError, uploadFile } = useChatUploads(chatId, { isStreaming: isBusy, draft, setDraft });

  const composerPad = embedded ? 'p-2' : 'p-3';
  const footerChrome = variant === 'plain' ? '' : 'border-t border-line bg-surface';

  return (
    <>
      {replyingTo ? (
        <ReplyDraftPreview target={replyingTo} onCancel={onCancelReply} />
      ) : null}
      {uploadError ? (
        <div className="shrink-0 border-t border-accent-danger/30 bg-accent-danger/5 px-3 py-1.5 text-[11px] text-accent-danger">
          ⚠ {uploadError}
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="ml-2 underline-offset-2 hover:underline"
          >dismiss</button>
        </div>
      ) : null}
      {/* A1: a Telegram (channel) chat is a READ-ONLY mirror in web — replace the
          composer with a note (the conversation is driven from Telegram). */}
      {readOnly ? (
        <footer className={`shrink-0 border-t border-line bg-surface text-center text-[12px] italic text-ink-mute ${composerPad}`}>
          Read-only mirror of your Telegram chat — reply from Telegram.
        </footer>
      ) : (
      // v2.64 — paddingBottom: env(safe-area-inset-bottom) keeps the composer
      // clear of the home indicator / Dynamic Island (paired with the V2ChatPage
      // 100dvh switch). Falls back to 0 on browsers without safe-area-inset.
      <footer
        className={`relative shrink-0 flex items-stretch gap-2 ${footerChrome} ${composerPad}`}
        // Bottom gutter must match the side padding (composerPad) so every element
        // — textarea + buttons — sits INSIDE the row's gutter. The var defaults to
        // the base padding (was 0px → no bottom gutter on desktop); safe-area still
        // wins on mobile when larger.
        style={{ paddingBottom: `max(var(--composer-pad-bottom, ${embedded ? '0.5rem' : '0.75rem'}), env(safe-area-inset-bottom, 0px))` }}
      >
        {/* STT — hands-free status (live) takes precedence; else the error note. */}
        {handsFree.isActive ? (
          <div className="absolute -top-9 left-1/2 z-20 max-w-[92%] -translate-x-1/2 truncate rounded-md border border-danger bg-danger-soft px-3 py-1.5 text-[12px] text-accent-danger shadow-pop">
            🎙️ Hands-free — say <strong>“send”</strong> to send, <strong>“stop”</strong> to end{handsFree.interim ? ` · ${handsFree.interim}` : '…'}
          </div>
        ) : micErrorNote ? (
          <div className="absolute -top-9 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-md border border-danger bg-danger-soft px-3 py-1.5 text-[12px] text-accent-danger shadow-pop">
            {micErrorNote}
          </div>
        ) : null}
        {/* Hidden file input — triggered by the paperclip button. Accept
            attribute matches the server's allowlist (4 image MIMEs +
            mp4). Re-assigning value='' after change lets the user pick
            the same file again later if they want. */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp,video/mp4"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            if (file) void uploadFile(file);
            if (e.target) e.target.value = '';
          }}
        />
        {/* Karsten 2026-06-03 — composer button column.
            • Main chat (non-embedded): stacked vertically — emoji ON
              TOP of paperclip. Each button is flex-1 so the two split
              the 2-row textarea height with the gap-1 between.
            • Embedded (dashboard chat cell): laid out horizontally —
              paperclip LEFT, emoji RIGHT. Each button is fixed h-9
              (matches the 1-row textarea). */}
        {(features.attach || features.emoji) ? (
        <div className={"shrink-0 relative flex gap-1 " + (embedded ? "flex-row" : "flex-col")}>
          {/* Paperclip — rendered first in the JSX so source order matches
              embedded's left-to-right reading direction; in main-chat
              flex-col mode it's still visually below because we add an
              `order-2` class so the emoji (order-1) stacks above. */}
          {features.attach ? (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            title="Attach image or MP4 video"
            aria-label="Attach image or video"
            className={
              "inline-flex w-8 items-center justify-center rounded-md border border-line bg-surface text-[13px] text-ink-mute hover:border-line-strong hover:bg-bg-2 hover:text-ink disabled:opacity-50 " +
              (embedded ? "h-9 order-1" : "flex-1 min-h-0 order-2")
            }
          >
            {uploading ? <span className="text-xs">…</span> : <span aria-hidden="true">📎</span>}
          </button>
          ) : null}
          {features.emoji ? (
          <>
          <button
            type="button"
            onClick={() => setEmojiPopupOpen((v) => !v)}
            title="Insert emoji"
            aria-label="Insert emoji"
            aria-pressed={emojiPopupOpen}
            className={
              "inline-flex w-8 items-center justify-center rounded-md border border-line text-[13px] text-ink-mute hover:border-line-strong hover:bg-bg-2 hover:text-ink disabled:opacity-50 " +
              (embedded ? "h-9 order-2" : "flex-1 min-h-0 order-1") + " " +
              (emojiPopupOpen ? "bg-bg-2 text-ink" : "bg-surface")
            }
          >
            <span aria-hidden="true">😀</span>
          </button>
          {emojiPopupOpen ? (
            <>
              {/* Click-away catcher — covers the rest of the viewport
                  with an invisible layer that closes the popup. Avoids
                  the document-listener dance. */}
              <button
                type="button"
                aria-label="Close emoji picker"
                onClick={() => setEmojiPopupOpen(false)}
                className="fixed inset-0 z-10 cursor-default bg-transparent"
              />
              {/* Karsten 2026-06-03 — tray-style popup with EXPLICIT
                  pixel widths so Tailwind JIT can't drop the grid
                  template + emojis can't crowd each other. Container is
                  10 × 36 (button) + 9 × 10 (gap) + 24 (padding) = 474px
                  wide. Each cell is its own 36×36 frame and the emoji
                  glyph renders at 20px, centred. */}
              <div
                className="absolute bottom-full left-0 mb-2 z-20 rounded-lg border border-line bg-surface shadow-pop"
                style={{ padding: 6, width: 417 }}
              >
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(10, 36px)',
                    columnGap: 5,
                    rowGap: 5,
                  }}
                >
                  {COMPOSER_EMOJIS.flatMap((row, ri) =>
                    row.map((g, ci) => (
                      <button
                        key={`${ri}-${ci}`}
                        type="button"
                        onClick={() => { insertEmoji(g); setEmojiPopupOpen(false); }}
                        title={`Insert ${g}`}
                        className="inline-flex items-center justify-center rounded hover:bg-bg-2"
                        style={{
                          width: 36, height: 36,
                          fontSize: 20, lineHeight: 1,
                        }}
                      >
                        <span aria-hidden="true">{g}</span>
                      </button>
                    )),
                  )}
                </div>
              </div>
            </>
          ) : null}
          </>
          ) : null}
        </div>
        ) : null}
        <div className="relative flex-1 flex flex-col">
        <textarea
          ref={inputRef}
          /* Karsten 2026-06-03 — embedded (dashboard chat cell) uses a
             single-line input row to keep the cell compact; the master
             chat module keeps the two-line composer. Attach + Send button
             sizes are unchanged in both contexts. */
          rows={composerRows ?? (embedded ? 1 : 2)}
          placeholder={placeholder}
          value={draft}
          onContextMenu={(e) => {
            // Composer AI menu — only when opted in AND the adapter offers the
            // optional aiAssist slot (risk #8: absent ⇒ affordance hidden) AND
            // there's a selection; otherwise fall through to the native
            // browser menu (D2/D4).
            if (!features.aiAssist || !adapter.aiAssist) return;
            const el = e.currentTarget;
            const start = el.selectionStart ?? 0;
            const end = el.selectionEnd ?? 0;
            if (start === end) return;
            e.preventDefault();
            setAiMenu({ x: e.clientX, y: e.clientY, range: { start, end }, text: el.value.slice(start, end) });
          }}
          onChange={(e) => {
            const val = e.target.value;
            setDraft(val);
            // v2.102 — fire cache pre-warm once the first WORD is typed per
            // chat (background fire-and-forget; backend de-dupes).
            maybeFireWarm(val);
            // @-mention detection: find the last @ before cursor; the
            // query is what comes after it up to whitespace/newline.
            // Only opens when @ is at start-of-line or preceded by a
            // space, so mid-word @ symbols (email addresses, etc.)
            // don't trigger the popup.
            if (features.mentions) {
              const cursor = e.target.selectionStart;
              const before = val.slice(0, cursor);
              const atIdx = before.lastIndexOf('@');
              if (atIdx >= 0 && (atIdx === 0 || /\s/.test(before[atIdx - 1]))) {
                const query = before.slice(atIdx + 1);
                if (!/\n/.test(query)) {
                  setMentionQuery(query);
                  setMentionIdx(0);
                  return;
                }
              }
              setMentionQuery(null);
            }
          }}
          onKeyDown={(e) => {
            // Mention popup navigation takes precedence over send-on-Enter.
            if (features.mentions && mentionQuery !== null && mentionResults.length > 0) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setMentionIdx((i) => Math.min(i + 1, mentionResults.length - 1));
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setMentionIdx((i) => Math.max(i - 1, 0));
                return;
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                insertMention(mentionResults[mentionIdx].name);
                return;
              }
              if (e.key === 'Escape') {
                setMentionQuery(null);
                return;
              }
            }
            if (enterCommits) {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void onSubmit();
              }
            } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void onSubmit();
            }
          }}
          onPaste={(e) => {
            // Image paste from clipboard — most common path is screen-
            // shot → Ctrl-V into the textarea. Match v1's behaviour:
            // grab the first image item, upload it as a chat attachment
            // (with the typed text — if any — as the caption). Gated on
            // the attach feature — otherwise never intercept the paste.
            if (!features.attach) return;
            const items = e.clipboardData?.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
              if (items[i].type.startsWith('image/')) {
                e.preventDefault();
                const file = items[i].getAsFile();
                if (file) void uploadFile(file);
                return;
              }
            }
          }}
          className="flex-1 h-full w-full resize-none rounded-md border border-line bg-surface px-2 py-1.5 text-[14px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
        />
        {/* @-mention popup — anchored to the textarea wrapper. Rendered
            above the textarea (bottom-full) so it never gets cropped
            by the chat scroller. Mouse-down (not click) so the textarea
            doesn't blur before insertMention runs. */}
        {features.mentions && mentionQuery !== null && mentionResults.length > 0 ? (
          <div className="absolute bottom-full left-0 mb-1 w-full overflow-hidden rounded-md border border-line bg-surface shadow-pop z-10">
            {mentionResults.map((u, i) => (
              <button
                key={u.id}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); insertMention(u.name); }}
                className={
                  'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[13px] ' +
                  (i === mentionIdx ? 'bg-accent-soft text-accent-ink' : 'text-ink hover:bg-bg-2')
                }
              >
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="truncate font-medium text-accent">@{u.name}</span>
                  {u.isAgent && u.role ? (
                    <span className="truncate text-[11.5px] text-ink-mute">{u.role}</span>
                  ) : null}
                </span>
                {u.isAgent && u.badge ? (
                  <span className="shrink-0 rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-accent-ink">
                    {u.badge}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
        </div>
        {/* v2.36 (Karsten 2026-06-07) — composer is always usable;
            the agent-replying state lives in the pill above (with its
            own ✕ stop affordance). Sending while a reply is streaming
            calls stop() first via onSubmit (the thread's sendMessage,
            useChatStream) — ChatGPT pattern,
            cleanly interrupts and starts the new turn. */}
        {/* STT — mic-to-text dictation button (tap-to-toggle). Hidden when the
            chosen engine can't run here. Active = pulsing red + timer;
            transcribing (cloud) = spinner. Engine = cloud (upload) or browser
            (Web Speech), per the user's setting. */}
        {features.mic && micSupported && voiceInputEnabled && sttEnabled ? (
          <button
            type="button"
            onClick={() => void handleMicClick()}
            disabled={transcribing || isBlocked || handsFree.isActive}
            title={
              transcribing ? 'Transcribing…'
              : micActive ? 'Stop & transcribe'
              : micErrorNote ?? `Dictate a message (${effectiveEngine === 'web_speech' ? 'browser' : 'AI'})`
            }
            aria-label="Dictate a message"
            aria-pressed={micActive}
            className={
              "shrink-0 inline-flex w-9 items-center justify-center rounded-md border text-[13px] disabled:opacity-50 " +
              (micActive
                ? "border-danger bg-danger-soft text-accent-danger animate-pulse"
                : "border-line bg-surface text-ink-mute hover:border-line-strong hover:bg-bg-2 hover:text-ink")
            }
          >
            {transcribing
              ? <span className="text-xs">…</span>
              : micActive
                ? <span className="text-[11px] font-semibold tabular-nums">{Math.floor(recSecs / 60)}:{String(recSecs % 60).padStart(2, '0')}</span>
                : <span aria-hidden="true">🎤</span>}
          </button>
        ) : null}
        {/* STT Stage 5 — hands-free continuous dictation (browser engine only).
            Tap to enable; then say "send" to send each message, "stop" to end. */}
        {features.handsFree && effectiveEngine === 'web_speech' && voiceInputEnabled && sttEnabled && handsFree.isSupported ? (
          <button
            type="button"
            onClick={() => (handsFree.isActive ? handsFree.stop() : handsFree.start())}
            disabled={isBlocked || micActive}
            title={handsFree.isActive
              ? "Hands-free on — say 'send' to send, 'stop' to end"
              : 'Hands-free dictation — say "send" to send each message, "stop" to end'}
            aria-label="Hands-free dictation"
            aria-pressed={handsFree.isActive}
            className={
              "shrink-0 inline-flex w-9 items-center justify-center rounded-md border text-[13px] disabled:opacity-50 " +
              (handsFree.isActive
                ? "border-danger bg-danger-soft text-accent-danger animate-pulse"
                : "border-line bg-surface text-ink-mute hover:border-line-strong hover:bg-bg-2 hover:text-ink")
            }
          >
            <span aria-hidden="true">🎙️</span>
          </button>
        ) : null}
        <button
          onClick={() => void onSubmit()}
          disabled={!draft.trim() || uploading || isBlocked}
          title={isBlocked ? 'Chat is compressing — try again in a moment' : undefined}
          className="shrink-0 inline-flex items-center justify-center rounded-md bg-accent px-3 text-[12px] font-semibold leading-none text-white hover:bg-accent/90 disabled:opacity-50"
        >{submitLabel}</button>
      </footer>
      )}
      {aiMenu ? (
        <ChatComposerAIMenu
          x={aiMenu.x}
          y={aiMenu.y}
          chatId={chatId}
          selectedText={aiMenu.text}
          range={aiMenu.range}
          textareaRef={inputRef}
          showBuilder={chatHasAgent}
          scope={aiCleanScope}
          onClose={() => setAiMenu(null)}
        />
      ) : null}
    </>
  );
}
