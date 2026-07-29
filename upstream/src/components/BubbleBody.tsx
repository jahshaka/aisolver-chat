import React from 'react';
import { SimpleMarkdown } from '../primitives/SimpleMarkdown.js';
import { ExternalLink, splitWithUrls } from '../primitives/ExternalLink.js';
import { biTriggerLabel, BI_AUTO_ALERT_MARKER } from './bubbleHelpers.js';

// ────────────────────────────────────────────────────────────────────
// renderBubbleBody / MeBubbleBody / ForwardedBubbleBody — body renderers
//
// Three paths:
//   1. Body starts with `[Forwarded from X]\n\n…` (regardless of isMe):
//      render a small italic "Forwarded from X" header pill, then run
//      the original body through SimpleMarkdown so agent **bold** / ##
//      headings / lists survive the forward. Karsten 2026-06-02 — before
//      this fix the "me" bubble plain-text render path was showing raw
//      markdown asterisks / hash marks instead of formatted text.
//   2. isMe=true, normal body: MeBubbleBody (plain text + URL auto-link).
//   3. isMe=false, normal body: SimpleMarkdown (full markdown rendering).
// ────────────────────────────────────────────────────────────────────

const FORWARDED_RE = /^\[Forwarded from ([^\]]+)\]\n\n([\s\S]*)$/;

export function renderBubbleBody(text: string, isMe: boolean): React.ReactElement {
  // BI pipeline triggers can arrive on EITHER side of the dashboard chat (the pipeline inserts
  // them via the BI user) — intercept before any renderer so the raw payload never shows. The
  // chip is attributed to the BI ANALYST: the monitoring/analysis layer is what surfaces alert
  // work to the BI agent — the handoff must not read as the user's (or the agent's own) doing.
  const trigger = biTriggerLabel(text);
  if (trigger) return <div className="text-[12.5px] italic opacity-80">⚙ BI analyst · {trigger}</div>;
  // Auto (no-LLM) monitor alerts relayed through the agent's side of the chat — render the alert
  // body under an explicit "surfaced by the BI analyst" header instead of as agent-authored prose.
  if (text.startsWith(BI_AUTO_ALERT_MARKER)) {
    const body = text.slice(BI_AUTO_ALERT_MARKER.length).replace(/^\n+/, '');
    return (
      <>
        <div className={isMe ? 'mb-1 text-[11px] italic text-white/75' : 'mb-1 text-[11px] italic text-ink-mute'}>⚙ BI analyst · monitor alert</div>
        <SimpleMarkdown text={body} />
      </>
    );
  }
  const m = FORWARDED_RE.exec(text);
  if (m) {
    return <ForwardedBubbleBody from={m[1]} body={m[2]} mine={isMe} />;
  }
  return isMe ? <MeBubbleBody text={text} /> : <SimpleMarkdown text={text} />;
}

function ForwardedBubbleBody({ from, body, mine }: { from: string; body: string; mine: boolean }): React.ReactElement {
  const headerCls = mine
    ? 'mb-1 text-[11px] italic text-white/75'
    : 'mb-1 text-[11px] italic text-ink-mute';
  return (
    <>
      <div className={headerCls}>↪ Forwarded from {from}</div>
      <SimpleMarkdown text={body} />
    </>
  );
}

function MeBubbleBody({ text }: { text: string }): React.ReactElement {
  const segs = splitWithUrls(text);
  if (segs.length === 1 && segs[0].kind === 'text') {
    return <div className="whitespace-pre-wrap">{text}</div>;
  }
  return (
    <div className="whitespace-pre-wrap">
      {segs.map((seg, i) =>
        seg.kind === 'url'
          ? <ExternalLink key={i} href={seg.href}>{seg.value}</ExternalLink>
          : <React.Fragment key={i}>{seg.value}</React.Fragment>
      )}
    </div>
  );
}
