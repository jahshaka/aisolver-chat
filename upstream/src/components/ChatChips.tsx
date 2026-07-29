import React, { useState } from 'react';
import { SimpleMarkdown } from '../primitives/SimpleMarkdown.js';
import { type StreamingToolUse, type ArtifactRef, openArtifactRef, capitalize } from './bubbleHelpers.js';

export function DebugTraceBlock({ trace }: { trace: string }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const summaryMatch = /Debug trace\*\* — ([^\n]+)/.exec(trace);
  const summary = summaryMatch ? summaryMatch[1].trim() : 'trace';
  return (
    <div className="ml-1 text-[11px]">
      <button
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-0.5 text-ink-mute hover:text-ink"
      >
        <span>{open ? '▾' : '▸'}</span>
        <span className="font-mono">🛠️ debug · {summary}</span>
      </button>
      {open && (
        <div className="mt-1 rounded border border-line bg-black/5 p-2 max-w-full overflow-x-auto">
          <SimpleMarkdown text={trace} />
        </div>
      )}
    </div>
  );
}

export function ToolUseChip({
  tool, navigate, userLabel,
}: { tool: StreamingToolUse; navigate: (to: string) => void; userLabel?: string }): React.ReactElement {
  const color = tool.status === 'running' ? 'var(--color-ink-mute)' : tool.status === 'done' ? 'var(--color-accent-done)' : 'var(--color-accent-danger)';
  const icon = tool.status === 'running' ? '⏳' : tool.status === 'done' ? '✓' : '⚠';
  // Stage 3 commit #4 — when a userLabel is provided (the 4 slow
  // generation tools), render it as a friendly status line instead of
  // the raw tool name. Dev-mode chips keep showing the raw tool name
  // for debugging. Switch to a non-monospace font on labeled chips so
  // they read as UI text instead of a debug trace.
  const label = userLabel ?? tool.name;
  const isUserChip = userLabel !== undefined;
  return (
    <div
      className={
        'inline-flex items-center gap-1.5 rounded-full border bg-surface px-2.5 py-1 ' +
        (isUserChip ? 'text-[12px]' : 'text-[11px] font-mono')
      }
      style={{ borderColor: color }}
    >
      <span style={{ color }}>{icon}</span>
      <span className={isUserChip ? 'text-ink' : 'font-semibold text-ink'}>{label}</span>
      {tool.artifact && (
        <button
          onClick={() => openArtifactRef(tool.artifact!, navigate)}
          className="rounded-full border border-accent/30 bg-accent-soft px-1.5 py-0.5 text-[10px] text-accent-ink"
        >
          {tool.artifact.kind} #{tool.artifact.id}
        </button>
      )}
    </div>
  );
}

export function ArtifactCard({
  artifact, navigate, compact = false,
}: { artifact: ArtifactRef; navigate: (to: string) => void; compact?: boolean }): React.ReactElement {
  const label = artifact.label ?? `${artifact.kind === 'list' ? 'List' : capitalize(artifact.kind)} #${artifact.id}`;
  return (
    <button
      onClick={() => openArtifactRef(artifact, navigate)}
      className={
        'mt-1.5 flex w-full items-center gap-2 rounded-md border border-line bg-bg-2 text-left text-ink ' +
        (compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-[12px]')
      }
    >
      <span className="rounded bg-bg-3 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ink-mute">
        {artifact.kind}
      </span>
      <span className="flex-1 min-w-0 truncate">{label}</span>
      <span className="text-ink-faint">→</span>
    </button>
  );
}
