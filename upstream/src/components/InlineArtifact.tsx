// InlineArtifact — Track 3 — Inline Artifacts v1 inline thumbnail.
//
// Renders inside a chat-message bubble when m.artifact_id is set.
// The bubble is otherwise empty (the artifact handler INSERTs the
// chat_messages row with body=''); this component IS the visible
// content.
//
// Phase 1: a simple card showing 📊 + title + size + a click target.
//   Clicking calls onOpen(artifactId, version) — the parent
//   (ChatPage in Commit 13) opens the right-side ArtifactPane.
// Phase 2: TBD — maybe a tiny iframe preview, or the version
//   dropdown surfaces inline. Out of scope here.
//
// Self-contained data fetch via the adapter's OPTIONAL getArtifact slot
// (W2 #22 — aisolver: api('/api/chat-artifacts/:id'), api() + its billing
// dialogs stay host-side). Gets title, latest_version, size_bytes.
// Mirrors the InlineImage pattern of own-data-fetch on mount. An adapter
// without the slot renders nothing (risk #8: absent ⇒ affordance hidden).

import { useQuery } from '@tanstack/react-query';
import type { ArtifactMeta } from '../protocol/index.js';
import { useChatAdapter } from '../context.js';

// Per artifact_type, pick an icon + accent palette. HTML gets the
// 📊 "chart" feel (Phase 1 was chart-heavy); binary types get a
// document-leaning palette.
function iconForType(t: string): string {
  switch (t) {
    case 'pdf':  return '📄';
    case 'docx': return '📝';
    case 'xlsx': return '📊';   // sheets look chart-ish
    case 'pptx': return '🎞️';
    default:     return '📊';    // html (charts/diagrams/art)
  }
}

interface Props {
  artifactId: number;
  /** Called when the user clicks the thumbnail. Parent (ChatPage)
   *  opens the right-side artifact pane with this id + version. */
  onOpen: (artifactId: number, version: number) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function InlineArtifact({ artifactId, onOpen }: Props) {
  const adapter = useChatAdapter();
  const detailQ = useQuery<ArtifactMeta>({
    queryKey: ['chat-artifact', artifactId],
    queryFn: () => adapter.getArtifact!(artifactId),
    enabled: !!adapter.getArtifact,
  });

  if (!adapter.getArtifact) return null;

  // Loading skeleton — same shell, faded contents. Keeps the
  // bubble's footprint stable so scroll doesn't jump on load.
  if (detailQ.isLoading) {
    return (
      <div className="my-1 flex items-center gap-2 rounded-lg border border-line bg-bg-2 px-3 py-2 text-sm text-ink-mute">
        <span className="text-base">📊</span>
        <span className="italic">Loading artifact…</span>
      </div>
    );
  }

  if (detailQ.isError || !detailQ.data) {
    // 404 = the artifact row is gone or soft-deleted. The old silent-null
    // here dated from the LEGACY save-to-drive promote flow (which DELETEd
    // the row); the v2 promote no longer deletes, so a missing artifact now
    // only means a real deletion — hiding the card made artifacts appear to
    // vanish without a trace (prod audit 2026-07-13). Render a quiet
    // tombstone instead so the history stays honest.
    const status = (detailQ.error as { status?: number } | undefined)?.status;
    if (status === 404) {
      return (
        <div className="my-1 flex items-center gap-2 rounded-lg border border-dashed border-line bg-bg-2 px-3 py-2 text-xs italic text-ink-mute">
          <span className="text-base">📊</span>
          <span>Artifact removed</span>
        </div>
      );
    }
    return (
      <div className="my-1 rounded-lg border border-dashed border-accent-danger/30 bg-accent-danger/5 px-3 py-2 text-xs italic text-accent-danger">
        Couldn't load artifact #{artifactId}.
      </div>
    );
  }

  const { artifact, versions, latest_version } = detailQ.data;
  const latestVersionRow = versions[0];
  const versionCount = versions.length;
  const sizeLabel = latestVersionRow ? formatSize(latestVersionRow.size_bytes) : '—';
  const handleClick = () => {
    if (latest_version) onOpen(artifactId, latest_version);
  };

  // Karsten ruling 2026-07-22 (W3 addendum): the border utilities on the
  // brand 200/400 ramp steps were PHANTOMS (tokens undefined in the host —
  // both utilities silently dropped from the built CSS, so the border
  // actually rendered currentColor). Re-pointed at the nearest DEFINED ramp
  // steps: 100 for the resting border (a step above the 50 fill), 500 on
  // hover (the primary accent step below the dropped 400).
  return (
    <button
      type="button"
      onClick={handleClick}
      title="Click to open the artifact in the pane"
      className="my-1 flex w-full max-w-md items-center gap-3 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-left transition-colors hover:border-brand-500 hover:bg-brand-100"
    >
      <span className="shrink-0 text-2xl leading-none">{iconForType(artifact.artifact_type)}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-ink">{artifact.title}</div>
        <div className="mt-0.5 truncate text-[11px] text-ink-mute">
          {sizeLabel}
          {versionCount > 1 ? ` · v${latest_version} of ${versionCount}` : ''}
          {artifact.saved_to_drive_item_id ? ' · saved to drive ✓' : ''}
          {artifact.artifact_type !== 'html' && !artifact.saved_to_drive_item_id ? ' · preview (not saved)' : ''}
        </div>
      </div>
      <span className="shrink-0 text-xs text-brand-600">Open →</span>
    </button>
  );
}
