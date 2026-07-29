import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChatMessage } from '../components/bubbleHelpers.js';
import type { BackgroundJobKind } from '../components/BackgroundJobPill.js';
import type { ActiveJob, OrchJob } from '../protocol/index.js';
import { useChatAdapter } from '../context.js';

// Cache shapes keep the pre-adapter `{ jobs: [...] }` envelope under the
// LOCKED query keys (SD-2) — useChatMessages' R9 interval reads
// ['chat', id, 'active-jobs'] cross-hook and expects `.jobs`.
export type ApiActiveJobsResp = { jobs: ActiveJob[] };
type ApiOrchJobsResp = { jobs: OrchJob[] };

// ── v2.9 — Background-job pill row ────────────────────────────────
// Resurrection of the pre-Stage-3 async-task pill UX. Each pill is
// an in-flight slow_tool_* background job (image / document /
// artifact / fresh-agent ask). Bootstrap fetch on mount; live
// updates via the ambient `background_job_state` event (insert/run/
// complete/fail/cancel). Stacked left-to-right above the composer.
export interface ActiveJobPill {
  jobId: number;
  kind: BackgroundJobKind;
  label: string;
  startedAt: string;
}

export function useChatJobs(
  chatId: number,
  messages: ChatMessage[] | undefined,
): {
  jobPills: ActiveJobPill[];
  orchJobPills: Array<{ id: number; title: string; origin_chat_id: number | null; total: number; done: number }>;
  anyActiveJob: boolean;
} {
  const qc = useQueryClient();
  const adapter = useChatAdapter();

  // v2.23 — active background jobs as a React Query (was a local useState
  // + manual bootstrap + manual 10s polling backstop pre-v2.23). Server
  // is the source of truth; ambient events invalidate this query for fast
  // feedback; refetchInterval=3000 (while jobs exist) guarantees the UI
  // catches up within 3s even if WS misses the terminal frame entirely.
  // Karsten 2026-06-06 — chat 11/14 PDF repro: WS frame for the
  // background_job_state:completed dropped, 10s pill-poll window happened
  // to land just after user reloaded, deliverable invisible until reload.
  // R8 + R9 together remove all single-transport dependencies for this
  // UX path. (The poll backstops REMAIN here on purpose — W2 #24: polling
  // calls adapter methods, so it ports.)
  const activeJobsQ = useQuery<ApiActiveJobsResp>({
    queryKey: ['chat', chatId, 'active-jobs'],
    enabled: chatId > 0,
    queryFn: async () => ({ jobs: await adapter.getActiveJobs(chatId) }),
    refetchInterval: (q) => ((q.state.data?.jobs?.length ?? 0) > 0 ? 3000 : false),
    refetchIntervalInBackground: true,
  });
  const anyActiveJob = (activeJobsQ.data?.jobs?.length ?? 0) > 0;

  // Orch-v4 (Karsten 2026-07-04) — the ORCHESTRATION-job pill above the
  // composer ("<job title> · 2/3 work orders", linked to the Job Manager).
  // The v1 chat chip died at the v2 cutover and was never rebuilt; this is
  // its return, chat-scoped via the unscoped orch-jobs list filtered by
  // origin_chat_id. Live via the ambient jobs_changed event + a 5s poll
  // while a job is in flight.
  const orchJobsQ = useQuery<ApiOrchJobsResp>({
    queryKey: ['chat', chatId, 'orch-jobs'],
    enabled: chatId > 0,
    queryFn: async () => ({ jobs: await adapter.getOrchJobs() }),
    refetchInterval: (q) => ((q.state.data?.jobs ?? []).some((j) => j.origin_chat_id === chatId) ? 5000 : 30000),
    refetchIntervalInBackground: true,
  });
  const orchJobPills = useMemo(
    () => (orchJobsQ.data?.jobs ?? []).filter((j) => j.origin_chat_id === chatId),
    [orchJobsQ.data, chatId],
  );

  // v2.23 (Karsten 2026-06-06) — derived from activeJobsQ (server is the
  // truth, not a local useState mirror) and filtered through R2's
  // deliverable-driven cleanup. Replaces:
  //   - the pre-v2.23 `useState<ActiveJobPill[]>` + setJobPills callbacks
  //   - the v2.13 bootstrapPills + WS-resumed re-bootstrap effects
  //   - the v2.15 10s pill heartbeat poll (refetchInterval on the query
  //     subsumes it at 3s)
  //   - the early-v2.23 useEffect watching messagesQ.data and mutating
  //     local state
  //
  // Result: any path that updates activeJobsQ or messagesQ (WS event,
  // periodic poll, focus refetch, manual invalidate) gives the pill row
  // a consistent recompute. No local mirror to fall out of sync.
  const jobPills: ActiveJobPill[] = useMemo(() => {
    const raw = activeJobsQ.data?.jobs ?? [];
    if (raw.length === 0) return [];
    const msgs = messages ?? [];
    const result: ActiveJobPill[] = [];
    for (const j of raw) {
      // R2 — if a deliverable matching this job's kind already landed
      // in the messages list after the job's start, treat the pill as
      // resolved even if the active-jobs API still reports running
      // (small lag between row INSERT and `markCompleted`).
      const startMs = Date.parse(j.started_at);
      let resolved = false;
      for (const m of msgs) {
        const t = Date.parse(m.created_at as unknown as string);
        if (!Number.isFinite(t) || t < startMs) continue;
        if ((j.kind === 'generate_document' || j.kind === 'generate_artifact')
            && m.artifact_id != null) { resolved = true; break; }
      }
      if (resolved) continue;
      result.push({
        jobId: j.id,
        kind: j.kind as BackgroundJobKind,
        label: j.label,
        startedAt: j.started_at,
      });
    }
    return result;
  }, [activeJobsQ.data, messages]);

  // Ambient — fast-path invalidation. The query's 3s refetchInterval already
  // catches every state change; this just makes the UI feel instant
  // when the frame DOES arrive on time.
  useEffect(() => {
    const unsubs = [
      adapter.ambient.subscribe('background_job_state', (evt) => {
        if (evt.chat_id !== chatId) return;
        void qc.invalidateQueries({ queryKey: ['chat', chatId, 'active-jobs'] });
        void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
      }),
      // Orch-v4 — orchestration-job pill freshness (jobs_changed fires on
      // every job/WO state transition; the event carries no chat scope,
      // so just invalidate this chat's pill query).
      adapter.ambient.subscribe('jobs_changed', () => {
        void qc.invalidateQueries({ queryKey: ['chat', chatId, 'orch-jobs'] });
      }),
    ];
    return () => { unsubs.forEach((u) => u()); };
  }, [chatId, qc, adapter]);

  // Re-fetch active jobs + messages whenever the transport settles — the
  // resume replay handles in-flight frames already, but a stale
  // active-jobs cache from before disconnect would otherwise linger
  // until the next 3s tick. (Ambient 'resume' + 'resume_unavailable' —
  // aisolver: the tw:v2-ws-resumed / -resume-unavailable window pair.)
  useEffect(() => {
    const onSettled = (): void => {
      void qc.invalidateQueries({ queryKey: ['chat', chatId, 'active-jobs'] });
      void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
    };
    const unsubs = [
      adapter.ambient.subscribe('resume', onSettled),
      adapter.ambient.subscribe('resume_unavailable', onSettled),
    ];
    return () => { unsubs.forEach((u) => u()); };
  }, [chatId, qc, adapter]);

  return { jobPills, orchJobPills, anyActiveJob };
}
