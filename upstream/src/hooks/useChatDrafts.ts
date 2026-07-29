import React, { useEffect, useState } from 'react';

export function useChatDrafts(chatKey: number | string): { draft: string; setDraft: React.Dispatch<React.SetStateAction<string>> } {
  const draftKey = `tw:v2chatDraft:${chatKey}`;
  const [draft, setDraft] = useState<string>(() => {
    try { return sessionStorage.getItem(draftKey) ?? ''; } catch { return ''; }
  });
  // Karsten 2026-06-02 (v1.634 hotfix) — the persist effect previously
  // depended on [draft, draftKey] which meant it re-ran on EVERY chat
  // switch. At that exact moment `draftKey` already held the NEW chat's
  // key, but `draft` state still held the OLD chat's text (state hadn't
  // updated yet). The effect would then write the old chat's draft into
  // the new chat's sessionStorage key — clobbering whatever was there.
  // Hydrate ran next and read the just-clobbered value back, showing the
  // wrong text in every visited chat. Symptom: "the last thing I typed
  // gets spammed to every chat I open." Fix: persist depends ONLY on
  // `draft`, so it fires when the user types — not when they navigate.
  // The closure picks up the current chatId's draftKey naturally on
  // each render.
  useEffect(() => {
    try {
      if (draft) sessionStorage.setItem(draftKey, draft);
      else sessionStorage.removeItem(draftKey);
    } catch { /* private mode */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  useEffect(() => {
    // Hydrate fresh draft on chat-switch.
    try { setDraft(sessionStorage.getItem(draftKey) ?? ''); } catch { setDraft(''); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatKey]);

  return { draft, setDraft };
}
