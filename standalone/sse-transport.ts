/**
 * aisolver-chat — SSE turn transport (streaming `sendTurn` for any host).
 *
 * The protocol defines the turn lifecycle (ChatTurnLifecycleEvent + the
 * terminal clause), but until now the package only shipped the reference
 * adapter's BUFFERED transport — every streaming host re-derived the same
 * ~100 lines of subtle plumbing. This factory is that plumbing, once:
 *
 *   - TERMINAL CLAUSE enforced: exactly one terminal event per handle
 *     (agent_done | error | rejected | no_responder | transport_error),
 *     nothing emitted after it.
 *   - Verbatim frame forwarding: server frames are already protocol-shaped
 *     (`event:` = the lifecycle kind, `data:` = its JSON payload), so ANY
 *     kind — including stream_reset, skills_active, tool_* — passes through
 *     untouched and the thread handles it natively.
 *   - Silent-close synthesis: a stream that ends without a wire terminal
 *     becomes agent_done {stop_reason:'stream_closed'} if frames were seen,
 *     else the no_responder terminal.
 *   - Pre-stream rejection mapping: a non-OK response before any stream is
 *     ONE terminal `rejected` (409 defaults to code 'turn_in_progress' —
 *     the shared single-flight-lock idiom).
 *   - Stop-as-view-detach: abort() cancels the READER and synthesizes
 *     agent_done {stop_reason:'user_aborted'}. The server is expected to
 *     finish and persist the turn regardless; the post-terminal transcript
 *     refetch picks the full reply up. Not an error state.
 *   - Late-subscriber replay, in order (ChatTurnEventSource contract).
 *
 * The host supplies only the request shape. Typical use — override the
 * reference adapter's buffered transport with a streaming one:
 *
 *   const adapter = createReferenceChatAdapter(backend, { agent });
 *   adapter.sendTurn = createSseTurnTransport({
 *     request: (chatId, body) => ({
 *       url: '/api/chat/sessions/' + chatId + '/turn',
 *       init: {
 *         method: 'POST',
 *         credentials: 'same-origin',
 *         headers: { 'Content-Type': 'application/json' },
 *         body: JSON.stringify({ text: body }),
 *       },
 *     }),
 *   });
 *
 * First proven live as the minds master/host operator harness transport
 * (2026-08) and generalized here verbatim — behavior differences from that
 * implementation are bugs.
 */
import type {
  ChatTurnHandle,
  ChatTurnLifecycleEvent,
  SendTurnOptions,
  Unsubscribe,
} from '@aisolver/chat-ui/protocol';

/** What one turn-send should fetch. `init.signal` is managed by the transport (abort()). */
export interface SseTurnRequest {
  url: string;
  init?: RequestInit;
}

export interface SseTurnTransportOptions {
  /** Build the request for one turn. Called once per sendTurn. */
  request(chatId: number, body: string, opts?: SendTurnOptions): SseTurnRequest;
  /**
   * Map a pre-stream non-OK response to the `rejected` terminal's rejection
   * fields. Return null to use the default mapping (message from the JSON
   * body's `error` if present; 409 → code 'turn_in_progress').
   */
  mapRejection?(status: number, body: unknown): { code: string; message: string; detail?: string } | null;
  /** Injection point for tests / non-browser hosts. Default: global fetch. */
  fetchImpl?: typeof fetch;
}

/** Kinds that close a handle — the protocol's terminal clause. */
const TERMINALS: Record<string, true> = {
  agent_done: true,
  error: true,
  rejected: true,
  no_responder: true,
  transport_error: true,
};

/**
 * Create a streaming `ChatAdapter['sendTurn']` over a server-sent-events
 * turn route. See the module header for the exact lifecycle semantics.
 */
export function createSseTurnTransport(
  options: SseTurnTransportOptions,
): (chatId: number, body: string, opts?: SendTurnOptions) => ChatTurnHandle {
  const fetchImpl = options.fetchImpl ?? fetch;

  return function sendTurn(chatId: number, body: string, opts?: SendTurnOptions): ChatTurnHandle {
    const buffer: ChatTurnLifecycleEvent[] = [];
    const subs: Array<(evt: ChatTurnLifecycleEvent) => void> = [];
    let terminal = false;
    let sawFrame = false;
    let aborted = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    function emit(e: ChatTurnLifecycleEvent): void {
      if (terminal) return;
      if (TERMINALS[e.kind]) terminal = true;
      buffer.push(e);
      for (const cb of [...subs]) cb(e);
    }

    // Stream closed without a wire terminal: frames seen → synthesized
    // agent_done (stream_closed); nothing seen → no_responder.
    function closeWithoutTerminal(): void {
      if (terminal) return;
      if (sawFrame) emit({ kind: 'agent_done', message_id: null, stop_reason: 'stream_closed' } as ChatTurnLifecycleEvent);
      else emit({ kind: 'no_responder' } as ChatTurnLifecycleEvent);
    }

    // One SSE frame: 'event:' / 'data:' lines → {kind: event, ...data}.
    // Frames are protocol-shaped server-side; the payload is forwarded
    // verbatim under its kind. Unparseable/empty frames are dropped.
    function handleFrame(frame: string): void {
      const lines = frame.split('\n');
      let ev: string | null = null;
      let data = '';
      for (const ln of lines) {
        if (ln.startsWith('event:')) ev = ln.slice(6).trim();
        else if (ln.startsWith('data:')) {
          let v = ln.slice(5);
          if (v.startsWith(' ')) v = v.slice(1);
          data += (data ? '\n' : '') + v;
        }
      }
      if (!ev || !data) return;
      let payload: unknown;
      try { payload = JSON.parse(data); } catch { return; }
      if (!payload || typeof payload !== 'object') return;
      sawFrame = true;
      (payload as { kind: string }).kind = ev;
      emit(payload as ChatTurnLifecycleEvent);
    }

    const req = options.request(chatId, body, opts);
    fetchImpl(req.url, req.init)
      .then((r) => {
        if (!r.ok) {
          // Pre-stream rejection → ONE terminal 'rejected'.
          return r.json().then((d) => d, () => ({})).then((d: unknown) => {
            const custom = options.mapRejection?.(r.status, d) ?? null;
            const bodyMsg = (d as { error?: unknown })?.error;
            const message = custom?.message
              ?? (typeof bodyMsg === 'string' ? bodyMsg : 'turn failed (' + r.status + ')');
            const code = custom?.code ?? (r.status === 409 ? 'turn_in_progress' : 'http_error');
            emit({
              kind: 'rejected',
              rejection: { kind: 'http', status: r.status, code, message, detail: custom?.detail ?? message },
            } as ChatTurnLifecycleEvent);
          });
        }
        if (!r.body) {
          emit({ kind: 'transport_error', aborted: false, detail: 'no response body' } as ChatTurnLifecycleEvent);
          return undefined;
        }
        reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        const pump = (): Promise<void> =>
          reader!.read().then((step) => {
            if (step.done) { closeWithoutTerminal(); return undefined; }
            buf += dec.decode(step.value, { stream: true });
            let idx = buf.indexOf('\n\n');
            while (idx >= 0) {
              handleFrame(buf.slice(0, idx));
              buf = buf.slice(idx + 2);
              idx = buf.indexOf('\n\n');
            }
            return pump();
          });
        return pump();
      })
      .catch((e: unknown) => {
        if (aborted) { emit({ kind: 'agent_done', message_id: null, stop_reason: 'user_aborted' } as ChatTurnLifecycleEvent); return; }
        const detail = e instanceof Error && e.message ? e.message : 'network error';
        emit({ kind: 'transport_error', aborted: false, detail } as ChatTurnLifecycleEvent);
      });

    return {
      events: {
        subscribe(cb: (evt: ChatTurnLifecycleEvent) => void): Unsubscribe {
          for (const e of buffer) cb(e);
          subs.push(cb);
          return () => { const k = subs.indexOf(cb); if (k >= 0) subs.splice(k, 1); };
        },
      },
      abort(): void {
        aborted = true;
        try { reader?.cancel(); } catch { /* stream already closed */ }
        emit({ kind: 'agent_done', message_id: null, stop_reason: 'user_aborted' } as ChatTurnLifecycleEvent);
      },
    };
  };
}
