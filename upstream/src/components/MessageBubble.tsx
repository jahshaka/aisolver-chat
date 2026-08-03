import React, { useState } from 'react';
import {
  type ChatMessage,
  biTriggerLabel,
  splitOffDebugTrace,
  parseArtifactRef,
  readOfferLinkFromMetadata,
  readDebugTraceFromMetadata,
} from './bubbleHelpers.js';
import { renderBubbleBody } from './BubbleBody.js';
import { DebugTraceBlock, ArtifactCard } from './ChatChips.js';
import { BubbleContextMenu } from './BubbleContextMenu.js';
import {
  ReplyButton,
  CopyButton,
  PlayButton,
  ReactionButton,
  ReplyQuoteBubble,
  ReactionsRow,
  type ReplyableMessage,
  type ReactionEmoji,
} from './MessageActions.js';
import { UrlPreviewCard, extractPreviewableUrls } from './UrlPreviewCard.js';
import { ForwardMessageDialog } from './ForwardMessageDialog.js';
import { InlineImage } from './InlineImage.js';
import { InlineArtifact } from './InlineArtifact.js';
import { Avatar } from '../primitives/Avatar.js';

// ────────────────────────────────────────────────────────────────────
// Helpers (moved verbatim from V2ChatPage so the bubble + chips live
// next to the thread they belong to).
// ────────────────────────────────────────────────────────────────────

export function MessageBubble({
  message, chatOnly, currentUserId, currentUserName, chatId, navigate, onOpenArtifact, onReply, onReactionToggle, isDevEnv, embedded = false, hideBubbleActions = false, onSpeak,
}: {
  message: ChatMessage;
  /** Popover chat-only view — hides the dev-only debug block (the system_progress
   *  rows are already filtered out before this bubble renders). View-only. */
  chatOnly?: boolean;
  currentUserId: number;
  /** Karsten 2026-06-02 — caller's display name. Used by the right-click
   *  Forward dialog as the prefix author ("Forwarded from <currentUserName>")
   *  — forwards are always FROM the current user, NEVER from the original
   *  bubble author, even when forwarding someone else's message. The
   *  receiving party sees that YOU forwarded it; the original author isn't
   *  surfaced in the forward header. */
  currentUserName: string;
  /** Karsten 2026-06-02 — needed by the right-click Forward dialog to
   *  exclude the source chat from the forward-target picker. */
  chatId: number;
  navigate: (to: string) => void;
  onOpenArtifact: (artifactId: number, version: number) => void;
  onReply: (target: ReplyableMessage) => void;
  onReactionToggle: (messageId: number, emoji: ReactionEmoji) => Promise<void> | void;
  /** Karsten 2026-06-01 (v1.616) — dev/prod env passed in from the
   *  V2ChatThread parent which owns the /api/version query. Gates the
   *  persisted bubble's collapsible 🛠️ debug chip the same way the
   *  v1.615 streaming bubble gates its in-flight version. */
  isDevEnv: boolean;
  /** Embedded in a narrow column (BP / dashboard chat cell) → bubbles go wider so they don't read as ~40%. */
  embedded?: boolean;
  /** Hide the per-bubble side actions (reaction/reply/copy) so the bubble
   *  reclaims the ~98px the always-laid-out cluster reserves. Width cap kept. */
  hideBubbleActions?: boolean;
  /** TTS add-on (optional): resolve message text to spoken audio. Present ⇒ assistant bubbles get a
   *  hover-reveal ▶ play action (fourth in the cluster); absent ⇒ hidden (the optional-capability rule). */
  onSpeak?: (text: string, opts: { messageId: number; signal?: AbortSignal }) => Promise<Blob>;
}): React.ReactElement {
  const isMe = message.sender_id === currentUserId;

  if (message.kind === 'system') {
    // BI pipeline triggers are inserted as kind='system' — this branch bypasses renderBubbleBody,
    // so without the same interception the raw [[BI_…]] JSON payload leaks (seen live 2026-07-12
    // at the top of a dashboard chat). Render the analyst chip here too.
    const trigger = biTriggerLabel(message.body ?? '');
    return (
      <div className="my-3 px-3 text-center text-[11px] text-ink-mute">
        {trigger ? <>⚙ BI analyst · {trigger}</> : (message.body || '(empty)')}
      </div>
    );
  }

  // Karsten 2026-06-01 (v1.630) — gate butler→specialist delegation
  // chatter to dev-only. delegate_in_chat (Squad Routing v3 Layer 4)
  // writes TWO rows per target per call:
  //   1. A system_progress marker with body "[[SQUAD_DELEGATE]] 🎯 ..."
  //      (green pill).
  //   2. A kind='squad_delegate_trigger' row carrying the prompt text
  //      sent to the target — the F10 router routes this row to the
  //      specific specialist via metadata.target_user_id.
  //
  // For a 3-target delegate, the chat surface shows 6 rows of internal
  // routing noise: 3 green markers + 3 butler bubbles parroting the
  // prompt. On prod we hide both kinds entirely; on dev they remain
  // visible for routing-decision tracing. Rows still persist in DB
  // (audit trail) and still emit notifyUser to keep downstream wakes
  // working — we just suppress the visual render here.
  // Same env-gate pattern as the dev-only debug-trace blocks (v1.615).
  const rawBodyForGate = message.body ?? '';
  const isDelegateMarker = rawBodyForGate.startsWith('[[SQUAD_DELEGATE]]');
  const isDelegateTrigger = message.kind === 'squad_delegate_trigger';
  // Legacy heartbeat rows only. The heartbeat poller was fully removed
  // (2026-07-16); no producer writes these anymore. Historical v1-era rows
  // were inserted as kind='user' with the ⏰ [Heartbeat] body prefix, so this
  // prefix check keeps the ~24 surviving rows hidden from users.
  const isHeartbeat = rawBodyForGate.startsWith('⏰ [Heartbeat]');
  if ((isDelegateMarker || isDelegateTrigger || isHeartbeat) && !isDevEnv) {
    return <React.Fragment />;
  }

  // Dev: strip the tag prefix for a cleaner read in the green pill. The
  // tag itself is structural ("identify squad-delegate rows when
  // rendering the recent-transitions tail in squadState.ts"); humans
  // looking at the chat just want the marker body.
  const rawBody = isDelegateMarker
    ? rawBodyForGate.replace(/^\[\[SQUAD_DELEGATE\]\]\s*/, '')
    : rawBodyForGate;
  const split = splitOffDebugTrace(rawBody);
  const artifact = split.body ? parseArtifactRef(split.body) : null;

  // Automation-fire marker pill. The scheduled-triggers poller
  // (apps/api .../wake/scheduledTriggersPoller.ts, SCHEDULE_MARKER_PREFIX)
  // inserts a system_progress row with body "⚡ Automation …" right before
  // the fired prompt. Detection rule: body prefix match — keep in sync with
  // the API constant. The old '⏰ Scheduled action' prefix must ALSO match:
  // persisted chat_messages rows carry it forever. Purple (av-purple token,
  // same /10 + text idiom as fileKinds.tsx) so it reads distinct from the
  // green skill-load pills.
  // The workflow-step marker ('▶ Workflow …', lib/workflows/execution.ts
  // WORKFLOW_MARKER_PREFIX) shares the purple pill treatment.
  const isScheduleMarker =
    message.kind === 'system_progress' &&
    (rawBodyForGate.startsWith('⚡ Automation') || rawBodyForGate.startsWith('⏰ Scheduled action')
      || rawBodyForGate.startsWith('▶ Workflow'));

  const bubbleClass = [
    'min-w-0 max-w-full overflow-hidden break-words rounded-xl px-3.5 py-2 text-[15px] leading-snug',
    message.kind === 'system_progress'
      ? (isScheduleMarker
          ? 'border border-[color:var(--color-av-purple)]/30 bg-[color:var(--color-av-purple)]/10 text-[color:var(--color-av-purple)]'
          : 'border border-ok-soft bg-ok-soft text-[color:var(--color-ok)]')
      : isMe
        ? 'bg-accent text-white'
        : 'border border-line bg-surface text-ink',
  ].join(' ');

  const alignClass = isMe ? 'self-end' : 'self-start';
  const artifactIdNum = Number(message.artifact_id ?? 0);
  const hasArtifact = Number.isFinite(artifactIdNum) && artifactIdNum > 0;
  const hasAttachedImage = !!message.image_filename;
  const hasAnyContent = !!split.body || hasArtifact || hasAttachedImage;

  if (!hasAnyContent) return <React.Fragment />;

  const isSystemProgress = message.kind === 'system_progress';
  const showActions = !isSystemProgress;
  const replyableTarget: ReplyableMessage = {
    id: message.id,
    sender_id: message.sender_id,
    sender_name: message.sender_name ?? null,
    body: split.body || message.body,
    image_filename: message.image_filename ?? null,
    artifact_id: message.artifact_id ?? null,
  };

  // Sender header — only for OTHER senders (not me), and only for
  // real chat rows (not system_progress). Tells you whose bubble it is
  // at a glance in group/squad chats; harmless in DMs (just an extra
  // tiny avatar). Karsten 2026-05-31.
  const showSenderHeader = !isMe && !isSystemProgress && (message.sender_name || message.sender_email);

  // Karsten 2026-06-02 — right-click on any chat bubble opens a small
  // context menu with React, Reply, Forward, Copy text. The React item
  // morphs the menu into the 6-emoji tray (same emojis as the hover
  // smile-button tray, REACTION_EMOJIS from MessageActions). The Forward
  // item opens a chat-picker dialog and copy-forwards the body with a
  // "[Forwarded from <sender>]" prefix into the chosen chat.
  const [bubbleMenu, setBubbleMenu] = useState<
    { x: number; y: number; mode: 'main' | 'react' } | null
  >(null);
  const [forwardOpen, setForwardOpen] = useState(false);

  const copyBodyToClipboard = (): void => {
    const text = (split.body || message.body || '').trim();
    if (!text) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => { /* denied */ });
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* noop */ }
      document.body.removeChild(ta);
    }
  };

  // Karsten 2026-06-02 — hard pixel cap on bubble max-width ONLY when
  // the body contains a URL. Non-URL bubbles stay at max-w-[75%] so a
  // long prose message can still use the full chat width. URL-bearing
  // bubbles cap at 520px so a URL longer than ~60-70 chars overflows
  // → break-words + the <wbr> hints inside ExternalLink → URL wraps
  // onto multiple lines (WhatsApp-style).
  //
  // Karsten 2026-06-03 — bump to 80% on mobile (< md / 768px) so chat
  // bubbles aren't cramped on narrow viewports; desktop stays 75%.
  const hasUrl = !!split.body && extractPreviewableUrls(split.body).length > 0;
  // v2.56 — bubble width caps. Karsten 2026-06-07: phone-width
  // viewports get 90% so bubbles take more of the screen (the prior
  // 80% was reading as a cramped two-column layout). Desktop stays at
  // 75% with the 520px URL cap so URL previews don't sprawl on wide
  // displays.
  const widthCls = embedded
    // Embedded narrow column: let bubbles use ~92% so they're readable (md: 75% reads as cramped ~40% in a 320px column).
    ? (hasUrl ? 'max-w-[92%] md:max-w-[min(92%,520px)]' : 'max-w-[92%]')
    : (hasUrl ? 'max-w-[90%] md:max-w-[min(75%,520px)]' : 'max-w-[90%] md:max-w-[75%]');
  return (
    <div
      id={`v2-chat-msg-${message.id}`}
      className={`group/msg flex flex-col gap-1 ${widthCls} ${alignClass}`}
      onContextMenu={showActions ? (e) => {
        e.preventDefault();
        setBubbleMenu({ x: e.clientX, y: e.clientY, mode: 'main' });
      } : undefined}
    >
      {showSenderHeader ? (
        <div className="flex items-center gap-1.5 self-start px-1">
          <Avatar
            user={{
              name: message.sender_name ?? null,
              email: message.sender_email ?? '',
              avatar: message.sender_avatar ?? null,
            }}
            size={18}
          />
          <span className="text-[11px] font-medium text-ink-soft">
            {message.sender_name ?? message.sender_email ?? `User #${message.sender_id}`}
          </span>
        </div>
      ) : null}
      <div className={`flex items-center gap-1.5 ${isMe ? 'flex-row-reverse' : 'flex-row'}`}>
        <div className={bubbleClass}>
          {message.reply_to ? (
            <ReplyQuoteBubble replyTo={message.reply_to} mine={isMe} />
          ) : null}
          {split.body ? renderBubbleBody(split.body, isMe) : null}
          {/* offer_link (multi-channel) — render a tappable button from metadata. */}
          {message.kind === 'offer_link'
            ? (() => {
                const offer = readOfferLinkFromMetadata(message.metadata);
                return offer ? (
                  <a
                    href={offer.url}
                    onClick={(e) => { e.preventDefault(); navigate(offer.url); }}
                    className="mt-2 inline-flex items-center gap-1.5 self-start rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent hover:border-brand-500"
                  >
                    🔗 {offer.label}
                  </a>
                ) : null;
              })()
            : null}
          {/* Karsten 2026-06-02 — WhatsApp-style inline preview cards
              under the bubble body for any URLs found in the text. Each
              card silently no-ops if the URL has no preview (OG missing,
              fetch error, etc.). Capped at 3 cards per bubble. */}
          {split.body
            ? extractPreviewableUrls(split.body).map((u) => (
                <UrlPreviewCard key={u} url={u} mine={isMe} />
              ))
            : null}
          {artifact && <ArtifactCard artifact={artifact} navigate={navigate} compact />}
        </div>
        {showActions && !hideBubbleActions ? (
          <div className="flex shrink-0 items-center gap-1">
            <ReactionButton
              messageId={message.id}
              alignTrayRight={isMe}
              onToggle={onReactionToggle}
            />
            <ReplyButton message={replyableTarget} onReply={onReply} />
            {/* Karsten 2026-06-02 — third bubble-side action; copies the
                message body to the clipboard so users can paste into the
                composer, a note, a task, etc. Same hover-reveal style as
                Reply + Reaction. Copies the plain body — the v1.521 reply-
                quote prepend is NOT included because the user typically
                wants the message content, not the bookkeeping wrapper. */}
            <CopyButton body={split.body || message.body} />
            {/* TTS add-on — assistant/other side only (you don't need your own words read back). */}
            {onSpeak && !isMe ? (
              <PlayButton text={split.body || message.body} messageId={message.id} speak={onSpeak} />
            ) : null}
          </div>
        ) : null}
      </div>
      {/* Karsten 2026-06-03 — artifact + generated/attached image cards
          render BELOW the bubble (column flow), not inside it. Aligned to
          the bubble side via self-start / self-end. Replaces the previous
          inside-bubble placement which produced a non-clickable "stub" feel
          and broke the card's hit target by stacking it inside the bubble
          padding. */}
      {(hasArtifact || hasAttachedImage) ? (
        <div className={`w-full max-w-md ${isMe ? 'self-end' : 'self-start'}`}>
          {hasArtifact && (
            <InlineArtifact artifactId={artifactIdNum} onOpen={onOpenArtifact} />
          )}
          {hasAttachedImage && (
            <InlineImage
              messageId={message.id}
              altText="Attached image"
            />
          )}
        </div>
      ) : null}
      {showActions && message.reactions && message.reactions.length > 0 ? (
        <div className={isMe ? 'self-end' : 'self-start'}>
          <ReactionsRow
            messageId={message.id}
            reactions={message.reactions}
            currentUserId={currentUserId}
            onToggle={onReactionToggle}
          />
        </div>
      ) : null}
      {isDevEnv && !chatOnly ? (() => {
        const fromMeta = readDebugTraceFromMetadata(message.metadata);
        const trace = fromMeta ?? split.trace;
        return trace ? <DebugTraceBlock trace={trace} /> : null;
      })() : null}
      <div className="text-[10px] text-ink-mute opacity-70 px-1">
        {new Date(message.created_at).toLocaleTimeString()}
      </div>
      {bubbleMenu ? (
        <BubbleContextMenu
          x={bubbleMenu.x}
          y={bubbleMenu.y}
          mode={bubbleMenu.mode}
          canCopy={!!(split.body || message.body)?.trim()}
          onReact={() => setBubbleMenu({ ...bubbleMenu, mode: 'react' })}
          onPickEmoji={(emoji) => {
            void onReactionToggle(message.id, emoji);
            setBubbleMenu(null);
          }}
          onReply={() => { onReply(replyableTarget); setBubbleMenu(null); }}
          onForward={() => { setForwardOpen(true); setBubbleMenu(null); }}
          onCopy={() => { copyBodyToClipboard(); setBubbleMenu(null); }}
          onClose={() => setBubbleMenu(null)}
        />
      ) : null}
      {forwardOpen ? (
        <ForwardMessageDialog
          message={{
            id: message.id,
            body: split.body || message.body || '',
          }}
          forwarderName={currentUserName}
          sourceChatId={chatId}
          onClose={() => setForwardOpen(false)}
        />
      ) : null}
    </div>
  );
}
