import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChatMessage } from '../components/bubbleHelpers.js';
import type { ActiveJob } from '../protocol/index.js';
import { useChatAdapter } from '../context.js';

export interface MessagesResponse {
  messages: ChatMessage[];
  has_more: boolean;
}

export function useChatMessages(
  chatId: number,
  opts: { currentUserId: number; onAgentArtifact?: (artifactId: number) => void },
): {
  messagesQ: ReturnType<typeof useQuery<MessagesResponse>>;
  olderPages: ChatMessage[];
  hasMore: boolean;
  loadingOlder: boolean;
  loadOlder: () => Promise<void>;
} {
  const qc = useQueryClient();
  const adapter = useChatAdapter();
  const { currentUserId } = opts;

  // ── History — paginated via adapter.getMessages({before}) ──────────
  const [olderPages, setOlderPages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);

  useEffect(() => {
    setOlderPages([]);
    setHasMore(true);
    setLoadingOlder(false);
  }, [chatId]);

  // 2026-06-09 — Clear chat refresh fix. olderPages holds messages
  // accumulated via "Load older" — query invalidation refreshes
  // messagesQ.data but NOT olderPages, so a clear that happens on the
  // currently-open chat (chatId unchanged) leaves the old messages
  // rendered until a manual reload. Subscribe to the adapter's ambient
  // chat_cleared event (aisolver: the tw:chat_cleared window event
  // dispatched by useLiveEvents on SSE chat_cleared AND by
  // ClearChatDialog's polling-success branch) and reset the page
  // state so the UI matches the server's cleared boundary instantly.
  useEffect(() => {
    return adapter.ambient.subscribe('chat_cleared', (evt) => {
      if (evt.chat_id !== chatId) return;
      setOlderPages([]);
      setHasMore(true);
      void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
    });
  }, [chatId, qc, adapter]);

  const messagesQ = useQuery<MessagesResponse>({
    queryKey: ['chat', chatId, 'messages'],
    enabled: chatId > 0,
    queryFn: async () => {
      // The page shape rides the protocol's open ChatMessageRecord; this
      // tree keeps its concrete ChatMessage view of the same wire rows.
      const data = (await adapter.getMessages(chatId)) as unknown as MessagesResponse;
      setHasMore(data.has_more);
      return data;
    },
    // R9 — refetch the messages list every 3s while ANY background job
    // is active for this chat. Even if WS drops every terminal frame,
    // the deliverable row lands in the UI within 3s of its DB INSERT.
    refetchInterval: () => ((qc.getQueryData<{ jobs: ActiveJob[] }>(['chat', chatId, 'active-jobs'])?.jobs?.length ?? 0) > 0 ? 3000 : false),
    refetchIntervalInBackground: true,
  });

  const loadOlder = async (): Promise<void> => {
    if (loadingOlder || !hasMore) return;
    const allMessages = [...olderPages, ...(messagesQ.data?.messages ?? [])];
    const oldest = allMessages[0];
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const page = (await adapter.getMessages(chatId, { before: oldest.id })) as unknown as MessagesResponse;
      setOlderPages((prev) => [...page.messages, ...prev]);
      setHasMore(page.has_more);
    } catch {
      // Failed page fetch — keep current state (the old `if (!r.ok) return`).
    } finally {
      setLoadingOlder(false);
    }
  };

  // Ambient chat_message — refetch on frames for the active chat; the
  // adapter's onIncomingMessage callback carries the HOST cache writes
  // (aisolver: the sidebar unread/preview invalidation) so this tree no
  // longer names host cache keys (SD-2).
  // Ref so the subscription below doesn't re-bind every render when
  // the parent passes a fresh inline onAgentArtifact closure.
  const onAgentArtifactRef = useRef(opts.onAgentArtifact);
  onAgentArtifactRef.current = opts.onAgentArtifact;
  useEffect(() => {
    return adapter.ambient.subscribe('chat_message', (evt) => {
      if (evt.chat_id === chatId) {
        void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
        // Auto-open an agent-delivered artifact the moment it hits this chat.
        // Only the DELIVERY message carries artifact_id (the "Building…" kickoff
        // does not), so this never fires before the artifact exists. Guard out
        // the viewer's own messages (they never carry artifact_id anyway).
        const artId = evt.message?.artifact_id;
        if (typeof artId === 'number' && artId > 0 && evt.sender_id !== currentUserId) {
          onAgentArtifactRef.current?.(artId);
        }
      }
      adapter.onIncomingMessage?.(evt.chat_id, evt);
    });
  }, [qc, chatId, currentUserId, adapter]);


  // The 4 slow generation tools render as in-line ToolUseChips on the
  // agent bubble (via streamingTools / USER_VISIBLE_SLOW_TOOLS below).
  // There is no separate async-task fetch or async_task_* SSE
  // subscription.

  // Mark-as-read. Host-side unread-pill invalidations moved behind
  // adapter.onMarkedRead (SD-2).
  useEffect(() => {
    if (chatId <= 0) return;
    if (!messagesQ.data || messagesQ.data.messages.length === 0) return;
    const ctrl = new AbortController();
    void adapter.markRead(chatId, { signal: ctrl.signal })
      .then(() => { adapter.onMarkedRead?.(chatId); })
      .catch(() => { /* aborted / non-fatal */ });
    return () => ctrl.abort();
  }, [chatId, messagesQ.data, qc, adapter]);

  return { messagesQ, olderPages, hasMore, loadingOlder, loadOlder };
}
