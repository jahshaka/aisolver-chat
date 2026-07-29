export interface StreamingToolUse {
  id: string;
  name: string;
  status: 'running' | 'done' | 'error';
  resultPreview: string | null;
  artifact: ArtifactRef | null;
}

export interface ArtifactRef {
  kind: 'list' | 'doc' | 'task' | 'drive' | 'file' | 'job' | 'work_order';
  id: number;
  label?: string;
}

/** BI pipeline trigger bodies ([[BI_…]] + a JSON payload) are internal plumbing the agent reads —
 *  never show the raw payload (an unbroken JSON blob also forced a horizontal scrollbar). Render a
 *  compact system chip naming what was requested instead. */
const BI_TRIGGER_LABELS: [string, string][] = [
  ['[[BI_ALERT_VERIFY]]', 'anomaly verification requested'],
  ['[[BI_ALERT_REPORT]]', 'alert report requested'],
  ['[[BI_MAINT_REPORT]]', 'maintenance report requested'],
];
/** The chip label for a BI pipeline trigger body, or null — shared by the normal-bubble AND
 *  kind='system' render branches (the system branch leaked raw JSON when it had its own lookup). */
export const biTriggerLabel = (text: string): string | null =>
  BI_TRIGGER_LABELS.find(([marker]) => text.startsWith(marker))?.[1] ?? null;
/** Auto-stats monitor alerts relayed into the chat (alerting/dispatch.ts surface 3) — the marker
 *  line is stripped and the alert renders under a "BI analyst" attribution header. */
export const BI_AUTO_ALERT_MARKER = '[[BI_AUTO_ALERT]]';

export function readDebugTraceFromMetadata(metadata: string | Record<string, unknown> | null | undefined): string | null {
  if (!metadata) return null;
  let parsed: Record<string, unknown>;
  if (typeof metadata === 'string') {
    try { parsed = JSON.parse(metadata) as Record<string, unknown>; }
    catch { return null; }
  } else {
    parsed = metadata;
  }
  const t = parsed.debug_trace;
  return typeof t === 'string' && t.length > 0 ? t : null;
}

export function readOfferLinkFromMetadata(
  metadata: string | Record<string, unknown> | null | undefined,
): { label: string; url: string } | null {
  if (!metadata) return null;
  let parsed: Record<string, unknown>;
  if (typeof metadata === 'string') {
    try { parsed = JSON.parse(metadata) as Record<string, unknown>; }
    catch { return null; }
  } else {
    parsed = metadata;
  }
  const o = parsed.offer_link as { label?: unknown; url?: unknown } | undefined;
  if (o && typeof o.label === 'string' && typeof o.url === 'string') {
    return { label: o.label, url: o.url };
  }
  return null;
}

export function splitOffDebugTrace(text: string): { body: string; trace: string | null } {
  const marker = '🛠️ **Debug trace**';
  const idx = text.indexOf(marker);
  if (idx === -1) return { body: text, trace: null };
  const body = text.slice(0, idx).replace(/\n*-{3,}\n*$/u, '').trimEnd();
  const trace = text.slice(idx).trimStart();
  return { body, trace };
}

export function openArtifactRef(a: ArtifactRef, navigate: (to: string) => void): void {
  switch (a.kind) {
    case 'list':       navigate(`/lists/${a.id}`); break;
    case 'doc':        navigate(`/files/doc/${a.id}`); break;
    // task refs land on /lists (no specific list — the artifact ref
    // doesn't carry the list id today). Was /lists?task=N pre-tasks-extraction.
    case 'task':       navigate(`/lists`); break;
    case 'drive':      navigate(`/drives?drive=${a.id}`); break;
    case 'file':       navigate(`/drives?item=${a.id}`); break;
    case 'job':        navigate(`/jobs?job=${a.id}`); break;
    case 'work_order': navigate(`/jobs?wo=${a.id}`); break;
  }
}

export function parseArtifactRef(text: string): ArtifactRef | null {
  const patterns: Array<[ArtifactRef['kind'], RegExp]> = [
    ['work_order', /work_order_id\s*=\s*(\d+)/i],
    ['job',        /job_id\s*=\s*(\d+)/i],
    ['list',       /(?:list_id|list_id)\s*=\s*(\d+)/i], // list_id kept: historical chat text predates the Lists rename
    ['doc',        /(?:doc_id|file_id)\s*=\s*(\d+)/i],
    ['task',       /task_id\s*=\s*(\d+)/i],
    ['drive',      /drive_id\s*=\s*(\d+)/i],
    ['file',       /(?:file_id|item_id)\s*=\s*(\d+)/i],
  ];
  for (const [kind, rx] of patterns) {
    const m = rx.exec(text);
    if (m) {
      const labelM = /"([^"]{1,80})"/.exec(text);
      return { kind, id: Number(m[1]), label: labelM?.[1] };
    }
  }
  return null;
}

export function capitalize(s: string): string {
  return s.length > 0 ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export interface ChatMessage {
  id: number;
  sender_id: number;
  body: string | null;
  kind: string;
  created_at: string;
  artifact_id?: number | null;
  image_filename?: string | null;
  metadata?: string | Record<string, unknown> | null;
  reply_to_message_id?: number | null;
  reply_to?: {
    id: number;
    sender_id: number;
    sender_name: string | null;
    body_preview: string | null;
    has_image: boolean;
    has_video: boolean;
    has_artifact?: boolean;
  } | null;
  reactions?: Array<{ emoji: string; user_id: number; user_name: string | null }>;
  sender_name?: string | null;
  /** Joined from users.avatar by the v1 messages SELECT — small image
   *  url (PNG) for the sender's chosen avatar, NULL when unset. */
  sender_avatar?: string | null;
  /** Joined from users.email — used by the Avatar primitive's
   *  color-hash so the initials tile is stable per-sender even when
   *  avatar is unset. */
  sender_email?: string | null;
}
