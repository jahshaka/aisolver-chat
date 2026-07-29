import React from 'react';
import { ExternalLink, splitWithUrls } from './ExternalLink.js';

/**
 * Lightweight markdown renderer for AI responses. Handles:
 *   - **bold** text
 *   - Headings (lines starting with #, ##, ###)
 *   - Bullet lists (lines starting with - or • or *)
 *   - Numbered lists (lines starting with 1. or 1) )
 *   - Blank lines as paragraph breaks
 *   - Inline `code` spans
 *   - ``` code blocks
 *
 * Wrapped in try/catch so malformed content never crashes the page.
 */
export function SimpleMarkdown({ text }: { text: string }) {
  try {
    return <SimpleMarkdownInner text={text} />;
  } catch {
    // Fallback: render as plain text
    return <div className="whitespace-pre-wrap">{text}</div>;
  }
}

function SimpleMarkdownInner({ text }: { text: string }) {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let listBuffer: string[] = [];
  let codeBlock: string[] | null = null;
  let tableBuffer: string[][] | null = null;

  function flushList() {
    if (listBuffer.length === 0) return;
    elements.push(
      <ul key={`ul-${elements.length}`} className="my-1.5 ml-4 list-disc space-y-0.5">
        {listBuffer.map((li, i) => <li key={i}>{formatInline(li)}</li>)}
      </ul>
    );
    listBuffer = [];
  }

  function flushTable() {
    if (!tableBuffer || tableBuffer.length === 0) { tableBuffer = null; return; }
    // Table needs at least a header row + separator (|---|---|) + 1 body row.
    // We accept header + body, skipping the separator row. If only 1 row is
    // present, render as normal text to avoid breaking non-table pipes.
    if (tableBuffer.length < 2) {
      for (const row of tableBuffer) {
        elements.push(<p key={`p-${elements.length}`} className="my-0.5">{formatInline(row.join(' | '))}</p>);
      }
      tableBuffer = null;
      return;
    }
    const [header, ...rest] = tableBuffer;
    // If the 2nd row looks like a separator (---), drop it.
    const body = rest[0] && rest[0].every(c => /^:?-+:?$/.test(c.trim())) ? rest.slice(1) : rest;
    elements.push(
      <div key={`tbl-${elements.length}`} className="my-2 max-w-full overflow-x-auto">
        <table className="min-w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-line">
              {header.map((h, i) => (
                <th key={i} className="px-2 py-1 text-left font-semibold">{formatInline(h)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, ri) => (
              <tr key={ri} className="border-b border-line-soft">
                {row.map((c, ci) => (
                  <td key={ci} className="px-2 py-1 align-top">{formatInline(c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    tableBuffer = null;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();

    // Code block handling
    if (trimmed.startsWith('```')) {
      if (codeBlock !== null) {
        // Close code block
        elements.push(
          <pre key={`code-${i}`} className="my-2 block w-full min-w-0 max-w-full overflow-x-auto whitespace-pre rounded-md bg-bg-2 p-2.5 text-xs font-mono">
            {codeBlock.join('\n')}
          </pre>
        );
        codeBlock = null;
      } else {
        flushList();
        flushTable();
        codeBlock = [];
      }
      continue;
    }
    if (codeBlock !== null) {
      codeBlock.push(line);
      continue;
    }

    // Table row: starts and ends with |, contains at least one |.
    // Cells are split on | (ignoring escaped \|).
    const tableRowMatch = /^\s*\|(.+)\|\s*$/.exec(line);
    if (tableRowMatch) {
      const cells = tableRowMatch[1].split('|').map(c => c.trim());
      if (!tableBuffer) { flushList(); tableBuffer = []; }
      tableBuffer.push(cells);
      continue;
    }
    if (tableBuffer) flushTable();

    if (/^[-•*]\s+/.test(trimmed)) {
      listBuffer.push(trimmed.replace(/^[-•*]\s+/, ''));
      continue;
    }
    if (/^\d+[.)]\s+/.test(trimmed)) {
      listBuffer.push(trimmed.replace(/^\d+[.)]\s+/, ''));
      continue;
    }

    flushList();

    if (trimmed === '') {
      elements.push(<div key={`br-${i}`} className="h-2" />);
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      const cls = level === 1
        ? 'text-base font-bold mt-3 mb-1'
        : level === 2
        ? 'text-sm font-bold mt-2.5 mb-0.5'
        : 'text-sm font-semibold mt-2 mb-0.5';
      elements.push(<div key={`h-${i}`} className={cls}>{formatInline(content)}</div>);
      continue;
    }

    elements.push(<p key={`p-${i}`} className="my-0.5">{formatInline(trimmed)}</p>);
  }

  // Flush any unclosed constructs at end of input
  if (codeBlock !== null && codeBlock.length > 0) {
    elements.push(
      <pre key="code-end" className="my-2 block w-full min-w-0 max-w-full overflow-x-auto whitespace-pre rounded-md bg-bg-2 p-2.5 text-xs font-mono">
        {codeBlock.join('\n')}
      </pre>
    );
  }
  flushList();
  flushTable();

  return <>{elements}</>;
}

/** Format inline markdown: **bold**, `code`, plus URL auto-linking. */
function formatInline(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let remaining = text;
  let key = 0;
  let safety = 0;

  // Helper: emit plain text that may contain URLs. Wraps any matched URL in
  // ExternalLink (which shows a redirect-confirmation dialog before opening
  // an arbitrary external site) and leaves the surrounding text alone.
  function pushTextWithUrls(s: string) {
    if (!s) return;
    for (const seg of splitWithUrls(s)) {
      if (seg.kind === 'url') {
        parts.push(<ExternalLink key={key++} href={seg.href}>{seg.value}</ExternalLink>);
      } else {
        parts.push(seg.value);
      }
    }
  }

  while (remaining.length > 0 && safety++ < 500) {
    const boldIdx = remaining.indexOf('**');
    const codeIdx = remaining.indexOf('`');
    const nextIdx = Math.min(
      boldIdx >= 0 ? boldIdx : Infinity,
      codeIdx >= 0 ? codeIdx : Infinity,
    );

    if (nextIdx === Infinity) {
      pushTextWithUrls(remaining);
      break;
    }

    if (nextIdx > 0) {
      pushTextWithUrls(remaining.slice(0, nextIdx));
    }

    if (remaining[nextIdx] === '`') {
      const end = remaining.indexOf('`', nextIdx + 1);
      if (end < 0) { pushTextWithUrls(remaining.slice(nextIdx)); break; }
      // Inline code spans render verbatim — don't auto-link URLs inside them.
      parts.push(
        <code key={key++} className="rounded bg-bg-2 px-1 py-0.5 text-xs font-mono">
          {remaining.slice(nextIdx + 1, end)}
        </code>
      );
      remaining = remaining.slice(end + 1);
    } else {
      const end = remaining.indexOf('**', nextIdx + 2);
      if (end < 0) { pushTextWithUrls(remaining.slice(nextIdx)); break; }
      parts.push(
        <strong key={key++} className="font-semibold">
          {remaining.slice(nextIdx + 2, end)}
        </strong>
      );
      remaining = remaining.slice(end + 2);
    }
  }

  return parts.length === 1 ? parts[0] : <>{parts}</>;
}
