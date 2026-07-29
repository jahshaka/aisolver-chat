/**
 * ForwardMessageDialog — pick a chat to forward a message into.
 *
 * Karsten 2026-06-02 — opened from the chat-bubble right-click "Forward"
 * item (V2ChatThread.tsx MessageBubble). Lists every chat the user is
 * in (direct + groups/squads/teams, same source as the sidebar), filters
 * via a search input, and on row-click POSTs the forwarded body to the
 * target chat via the v2 send endpoint.
 *
 * Forward shape: the body sent into the target chat is prefixed with
 * `[Forwarded from <original sender>]\n\n<original body>` so the target
 * recipient knows it's a forwarded message and who originally said it.
 * The forwarded row is just a normal user-kind message in the target
 * chat — no new kind, no schema change.
 */

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ChatSummary } from '../protocol/index.js';
import { Avatar } from '../primitives/Avatar.js';
import { useChatAdapter } from '../context.js';

interface Props {
  /** The original message being forwarded. Only the body is needed —
   *  the forward header always credits the CURRENT USER (the forwarder),
   *  not the original author. */
  message: {
    id: number;
    body: string | null;
  };
  /** Karsten 2026-06-02 — caller's display name. Forwards ALWAYS read
   *  "Forwarded from <forwarderName>" regardless of the original
   *  bubble's sender, including when the user forwards someone else's
   *  message. The receiving chat sees that YOU forwarded it. */
  forwarderName: string;
  /** The chat the message is currently in — excluded from the picker
   *  (it doesn't make sense to forward a message back into the same
   *  chat). */
  sourceChatId: number;
  onClose: () => void;
  /** Fires AFTER the forward POST succeeds. Parent may show a toast. */
  onForwarded?: (targetChatId: number) => void;
}

export function ForwardMessageDialog({ message, forwarderName, sourceChatId, onClose, onForwarded }: Props) {
  const adapter = useChatAdapter();
  const [filter, setFilter] = useState('');
  const [forwardingTo, setForwardingTo] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forwardedTo, setForwardedTo] = useState<number | null>(null);

  // W2 #17 — the /api/chats fetch + the V1ChatRow → row mapping moved into
  // adapter.listForwardTargets (the protocol ChatSummary is that mapped
  // shape). Filtering (source-chat + agent_team exclusion) stays here.
  const chatsQ = useQuery<ChatSummary[]>({
    queryKey: ['forward-dialog-chats'],
    queryFn: () => adapter.listForwardTargets(),
  });

  const filtered = useMemo(() => {
    const all = (chatsQ.data ?? []).filter((c) => {
      if (c.id === sourceChatId) return false;             // hide source
      if (c.type === 'agent_team') return false;           // hide agent-team chats (system surface)
      return true;
    });
    const q = filter.trim().toLowerCase();
    if (!q) return all;
    return all.filter((c) => `${c.display_name} ${c.email ?? ''} ${c.subtitle}`.toLowerCase().includes(q));
  }, [chatsQ.data, filter, sourceChatId]);

  const doForward = async (targetChatId: number): Promise<void> => {
    if (forwardingTo !== null) return;
    setError(null);
    setForwardingTo(targetChatId);
    try {
      // Karsten 2026-06-02 — forward header ALWAYS reads
      // "Forwarded from <forwarderName>" (the current user — the one
      // doing the forwarding), never the original bubble's author. Even
      // when forwarding someone else's message, the receiving chat sees
      // that YOU forwarded it. The composed body ships whole (#18 — the
      // contract's `forward(targetChatId, body)` takes the final text).
      const original = (message.body ?? '').trim();
      const forwardBody = `[Forwarded from ${forwarderName}]\n\n${original}`;
      await adapter.forward(targetChatId, forwardBody);
      setForwardedTo(targetChatId);
      onForwarded?.(targetChatId);
      // Brief confirmation, then close.
      setTimeout(onClose, 800);
    } catch (e) {
      // Server refusals carry `.status` from the adapter — same copy the
      // inline `if (!r.ok)` branch produced.
      const status = (e as Error & { status?: number }).status;
      setError(status !== undefined ? `Forward failed (${status}).` : ((e as Error).message || 'Forward failed'));
      setForwardingTo(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Forward message"
      className="fixed inset-0 z-[210] flex items-center justify-center bg-black/45 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-surface p-5 shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-1 text-base font-semibold text-ink">Forward message</h3>
        <p className="mb-3 truncate text-xs text-ink-mute">
          Forwarding as {forwarderName}
        </p>

        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Search chats…"
          className="mb-3 w-full rounded-md border border-line bg-bg p-2 text-sm text-ink placeholder:text-ink-mute focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/15"
        />

        {error ? (
          <div className="mb-2 rounded-md border border-accent-danger/30 bg-accent-danger/5 px-3 py-2 text-[12px] text-accent-danger">
            ⚠ {error}
          </div>
        ) : null}

        <div className="max-h-[360px] overflow-y-auto">
          {chatsQ.isLoading ? (
            <p className="px-2 py-4 text-sm italic text-ink-mute">Loading chats…</p>
          ) : filtered.length === 0 ? (
            <p className="px-2 py-4 text-sm italic text-ink-mute">
              {(chatsQ.data ?? []).length === 0 ? 'No other chats to forward to.' : 'No matches.'}
            </p>
          ) : (
            <ul className="m-0 list-none p-0">
              {filtered.map((c) => {
                const isForwarding = forwardingTo === c.id;
                const wasForwarded = forwardedTo === c.id;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => void doForward(c.id)}
                      disabled={forwardingTo !== null}
                      className={
                        'mb-1 flex w-full items-center gap-2.5 rounded-md p-2 text-left transition-colors disabled:opacity-50 ' +
                        (wasForwarded ? 'bg-ok-soft' : 'hover:bg-line-soft')
                      }
                    >
                      {c.is_butler ? (
                        <div className="rounded-full ring-2 ring-brand-500 ring-offset-2 ring-offset-surface">
                          <Avatar
                            user={{
                              email: c.email ?? '',
                              name: c.display_name,
                              first_name: c.first_name ?? null,
                              last_name: c.last_name ?? null,
                              avatar: c.avatar,
                            }}
                            size={28}
                          />
                        </div>
                      ) : (
                        <Avatar
                          user={{
                            email: c.email ?? '',
                            name: c.display_name,
                            first_name: c.first_name ?? null,
                            last_name: c.last_name ?? null,
                            avatar: c.avatar,
                          }}
                          size={32}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 truncate text-sm text-ink">
                          <span className="truncate">{c.display_name}</span>
                          {c.is_agent ? <span className="shrink-0 text-[11px] text-ink-mute">🤖</span> : null}
                        </div>
                        <div className="truncate text-[11px] text-ink-mute">{c.subtitle}</div>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium text-ink-mute">
                        {wasForwarded ? '✓ Sent' : isForwarding ? 'Sending…' : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm text-ink-soft hover:bg-bg-2"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
