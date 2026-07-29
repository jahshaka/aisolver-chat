/**
 * v2.9 — In-flight background-job pill.
 *
 * Resurrection of the pre-Stage-3 AsyncTaskPill, rewired for v2.1's
 * background_jobs substrate. One pill per active job, stacked left
 * to right in a row above the V2ChatThread composer. Each pill:
 *
 *   - kind icon (🎨 / 📄 / 📊 / 🧠)
 *   - friendly label ("Generating image", "Building artifact", …)
 *   - elapsed time ticker (1s tick from started_at)
 *   - cancel × (POSTs /api/v2/background-jobs/:id/cancel; optimistic
 *     "Cancelling…" state; pill removal happens via the
 *     `background_job_state` WS frame the cancel route fires)
 *
 * Data + lifecycle live in the parent V2ChatThread. This component is
 * purely presentational + handles its own cancel POST.
 */

import { useEffect, useState, useRef } from 'react';
import { Icon, type IconName } from '../primitives/Icon.js';
import { useChatAdapter } from '../context.js';

export type BackgroundJobKind = 'ask_fresh_agent' | 'generate_document' | 'generate_image' | 'generate_artifact';

const KIND_ICONS: Record<BackgroundJobKind, IconName> = {
  ask_fresh_agent: 'sparkles',
  generate_document: 'doc',
  generate_image: 'image',
  generate_artifact: 'sheet',
};

export interface BackgroundJobPillProps {
  jobId: number;
  kind: BackgroundJobKind;
  label: string;
  /** ISO 8601 string. Pill ticks elapsed seconds relative to this. */
  startedAt: string;
  /** Called when the user clicks Cancel — UX layer should remove
   *  the pill locally on optimism; the canonical removal happens
   *  via the `background_job_state` WS frame the cancel route fires. */
  onCancelled?: () => void;
}

function formatElapsed(ms: number): string {
  if (ms < 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}m ${sec}s`;
}

export function BackgroundJobPill({ jobId, kind, label, startedAt, onCancelled }: BackgroundJobPillProps) {
  const adapter = useChatAdapter();
  const [, setNow] = useState(Date.now());
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // 1s elapsed-time ticker. Effect re-runs only if startedAt changes
  // (won't for a mounted pill). Doesn't run when cancelling — the
  // "Cancelling…" text replaces the timer.
  useEffect(() => {
    if (cancelling) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt, cancelling]);

  const elapsedMs = Date.now() - new Date(startedAt).getTime();
  const elapsed = formatElapsed(elapsedMs);
  const icon: IconName = KIND_ICONS[kind] ?? 'sparkles';

  // Auto-clear the inline error toast after 4s.
  const errorTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!cancelError) return;
    if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
    errorTimerRef.current = window.setTimeout(() => setCancelError(null), 4000);
    return () => {
      if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
    };
  }, [cancelError]);

  const onCancel = async (): Promise<void> => {
    if (cancelling) return;
    setCancelling(true);
    try {
      await adapter.cancelJob(jobId); // W2 #20 — throws `HTTP <status>` on refusal
      onCancelled?.();
    } catch (e) {
      setCancelError((e as Error).message);
      setCancelling(false);
    }
  };

  return (
    <div className="inline-flex items-center gap-1.5 rounded-full border border-accent-success bg-accent-success/10 px-2.5 py-1 text-[12px] text-ink">
      <Icon name={icon} className="h-3.5 w-3.5 text-accent-success" />
      <span className="max-w-[160px] truncate font-medium">{label}</span>
      <span className="font-mono text-[11px] tabular-nums text-ink-mute">{cancelling ? 'Cancelling…' : elapsed}</span>
      {!cancelling && (
        <button
          onClick={() => void onCancel()}
          aria-label="Cancel"
          title="Cancel"
          className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-ink-mute hover:bg-accent-success/20 hover:text-accent-danger"
        >
          <Icon name="x" className="h-3 w-3" />
        </button>
      )}
      {cancelError && (
        <span className="ml-1 text-[11px] italic text-accent-danger">
          (error: {cancelError.slice(0, 30)})
        </span>
      )}
    </div>
  );
}
