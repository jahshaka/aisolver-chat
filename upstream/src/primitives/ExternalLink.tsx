import React, { useState } from 'react';

/**
 * Renders an external URL as a hyperlink that asks for confirmation before
 * opening. Used inside chat bubbles, AI responses, and other places where
 * user-supplied or model-generated text might include arbitrary links.
 *
 * The dialog is rendered inline (fixed-positioned, covers the viewport) so
 * the component is self-contained — drop it into any tree without wiring
 * up a global modal provider. Each instance manages its own open/close
 * state, so it's safe to render many side-by-side.
 *
 * Color is intentionally not hard-coded — uses `text-current` + underline
 * so the link inherits the surrounding text color (e.g. white text on a
 * brand-colored "mine" chat bubble, ink-on-surface on a non-mine bubble).
 * Callers that want a specific link color can override via an
 * `[&_a]:text-...` selector on a parent.
 */
/**
 * Splits a URL string into React nodes with <wbr> markers inserted at
 * natural break boundaries — after `/`, `?`, `&`, `=`, `-`, `.`, `_`.
 * Lets the browser break a long URL onto multiple lines like WhatsApp
 * does, without affecting non-URL text in the same bubble (Karsten
 * 2026-06-02). `<wbr>` is the standard HTML "word-break opportunity"
 * element — invisible, no style, just a hint to the line-breaker.
 *
 * Idempotent on non-string children — JSX nodes pass through verbatim.
 */
function withUrlBreakHints(node: React.ReactNode): React.ReactNode {
  if (typeof node !== 'string') return node;
  if (node.length < 30) return node; // short URLs don't need help
  const parts = node.split(/([/?&=.\-_])/);
  return parts.map((p, i) => (
    <React.Fragment key={i}>
      {p}
      {i < parts.length - 1 && /[/?&=.\-_]/.test(parts[i + 1] ?? '') === false ? <wbr /> : null}
    </React.Fragment>
  ));
}

export function ExternalLink({ href, children }: { href: string; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const rawLabel = children ?? href;
  const label = withUrlBreakHints(rawLabel);

  return (
    <>
      <a
        href={href}
        onClick={(e) => { e.preventDefault(); setOpen(true); }}
        className="text-current underline decoration-current/40 underline-offset-2 hover:decoration-current"
      >
        {label}
      </a>
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="external-link-title"
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 px-4"
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg bg-surface p-5 shadow-pop"
            style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))' }}
          >
            <h2 id="external-link-title" className="mb-1 text-base font-semibold text-ink">
              Open external link?
            </h2>
            <p className="mb-3 text-sm text-ink-soft">
              You're about to leave AISolver and open this link in a new tab:
            </p>
            <div className="mb-4 break-all rounded-md bg-bg-2 px-3 py-2 text-xs font-mono text-ink">
              {href}
            </div>
            <p className="mb-4 text-xs text-ink-mute">
              AISolver doesn't verify external sites. Only continue if you trust the source.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm text-ink active:bg-bg-2"
              >
                Cancel
              </button>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="rounded-md bg-brand-500 px-3 py-1.5 text-sm font-medium text-surface active:opacity-80"
              >
                Open link
              </a>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * A token from `splitWithUrls`. URL tokens carry both the displayed text
 * (`value`, what the user wrote) and the resolved navigation target
 * (`href`, with https:// prepended when missing).
 */
export type UrlSegment =
  | { kind: 'text'; value: string }
  | { kind: 'url'; value: string; href: string };

/**
 * Splits a string into an alternating sequence of plain-text segments and
 * URL segments. Useful for renderers that want to wrap detected URLs in an
 * `ExternalLink` while leaving the rest of the text untouched.
 *
 * Detects two URL forms:
 *   - explicit http(s) URLs ("https://example.com/path"), and
 *   - www-prefixed bare domains ("www.aisolver.com") — these get
 *     "https://" prepended for navigation but keep the bare form in the
 *     visible link text so the message reads as the user typed it.
 *
 * Bare domain detection without "www." (e.g. "example.com") is
 * intentionally NOT supported — too many false positives inside prose
 * ("file.md", "v1.2", "Section 4.1").
 *
 * Trailing punctuation is trimmed off the URL so a sentence-ending period
 * doesn't end up inside the href.
 */
export function splitWithUrls(text: string): UrlSegment[] {
  // First alternation: explicit scheme. Second: www-prefixed bare domain.
  // Word boundary on the www form prevents matches like "swww.example".
  const URL_RE = /(https?:\/\/[^\s<>()"']+)|(\bwww\.[^\s<>()"']+)/g;
  const out: UrlSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push({ kind: 'text', value: text.slice(lastIndex, match.index) });
    }
    let displayed = match[0];
    const trailingPunct = displayed.match(/[.,!?;:)\]}]+$/);
    if (trailingPunct) displayed = displayed.slice(0, displayed.length - trailingPunct[0].length);
    const href = displayed.startsWith('www.') ? `https://${displayed}` : displayed;
    out.push({ kind: 'url', value: displayed, href });
    lastIndex = match.index + displayed.length;
  }
  if (lastIndex < text.length) {
    out.push({ kind: 'text', value: text.slice(lastIndex) });
  }
  return out;
}
