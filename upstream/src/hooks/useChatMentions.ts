import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ChatParticipant, ChatRoster } from '../protocol/index.js';
import { useChatAdapter } from '../context.js';

export function useChatMentions(
  chatId: number,
  opts: {
    currentUserId: number;
    inputRef: React.RefObject<HTMLTextAreaElement | null>;
    draft: string;
    setDraft: React.Dispatch<React.SetStateAction<string>>;
  },
) {
  const { currentUserId, inputRef, draft, setDraft } = opts;
  const adapter = useChatAdapter();

  // @-mention popup. Three pieces of state + a ref to the textarea.
  // mentionQuery=null means the popup is closed; an empty string means
  // "user just typed @" and the full list is shown. The composer
  // affordance feeds the backend mention parsing (squad-router
  // fast-path).
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);

  // ── @-mention popup data (D3: adapter-supplied roster) ─────────────
  // The adapter owns BOTH sources the popup used to fetch itself —
  // members of the current chat plus (in butler chats) the user's full
  // agent roster so `@cto` etc. route through the butler — and the
  // butler-chat detection that switches between them. The aisolver impl
  // keeps the locked wire caches (['chat', id, 'members'], ['my-agents'])
  // alive underneath; this mapped view lives under its own chat-scoped
  // key so the host recovery sweep (the ['chat'] prefix) still covers it.
  const rosterQ = useQuery<ChatRoster>({
    queryKey: ['chat', chatId, 'roster'],
    enabled: chatId > 0,
    queryFn: () => adapter.getRoster(chatId),
  });

  // Builder gate (spec 2026-06-27 D1b): ANY chat that has an AI agent member
  // (direct agent/butler OR a group/team/squad containing an agent).
  const chatHasAgent = useMemo(
    () => (rosterQ.data?.participants ?? []).some((p) => p.isAgent),
    [rosterQ.data],
  );

  // Self-exclusion stays here (the adapter is viewer-agnostic; this hook
  // knows the current user). The adapter guarantees non-empty names.
  const mentionableUsers = useMemo(
    () => (rosterQ.data?.mentionables ?? []).filter((u) => u.id !== currentUserId),
    [rosterQ.data, currentUserId],
  );

  const mentionResults = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return mentionableUsers.filter((u: ChatParticipant) => {
      if (u.name.toLowerCase().includes(q)) return true;
      if (u.badge && u.badge.toLowerCase().includes(q)) return true;
      if (u.role && u.role.toLowerCase().includes(q)) return true;
      return false;
    }).slice(0, 6);
  }, [mentionQuery, mentionableUsers]);

  // Insert @<name> at the cursor, replacing the in-progress @<query>.
  // Produces a plain-text body the squad-routing fast-path can parse.
  const insertMention = (name: string): void => {
    const el = inputRef.current;
    if (!el) return;
    const cursor = el.selectionStart;
    const before = draft.slice(0, cursor);
    const atIdx = before.lastIndexOf('@');
    if (atIdx < 0) return;
    const after = draft.slice(cursor);
    const newDraft = before.slice(0, atIdx) + '@' + name + ' ' + after;
    setDraft(newDraft);
    setMentionQuery(null);
    setTimeout(() => {
      const newPos = atIdx + 1 + name.length + 1;
      el.setSelectionRange(newPos, newPos);
      el.focus();
    }, 0);
  };

  return { mentionQuery, setMentionQuery, mentionIdx, setMentionIdx, mentionResults, insertMention, chatHasAgent };
}
