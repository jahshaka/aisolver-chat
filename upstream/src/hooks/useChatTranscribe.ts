import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ChatUserSettings } from '../protocol/roster.js';
import type { SttConfig } from '../protocol/index.js';
import { useAudioRecorder } from './useAudioRecorder.js';
import { useWebSpeech } from './useWebSpeech.js';
import { useHandsFreeDictation } from './useHandsFreeDictation.js';
import { useChatAdapter } from '../context.js';

export function useChatTranscribe(
  chatId: number,
  opts: {
    inputRef: React.RefObject<HTMLTextAreaElement | null>;
    draft: string;
    setDraft: React.Dispatch<React.SetStateAction<string>>;
    sendMessage: (override?: string) => Promise<void>;
    settings: ChatUserSettings | undefined;
  },
) {
  const { inputRef, draft, setDraft, sendMessage, settings } = opts;
  const adapter = useChatAdapter();

  // STT Stage 1 — mic-to-text dictation. Tap to record, tap again to stop +
  // transcribe via adapter.transcribe (aisolver: /api/v2/transcribe, cloud
  // engine, system OpenAI key); the result is spliced into the draft at the
  // cursor (insertEmoji mechanics).
  const recorder = useAudioRecorder();
  const [transcribing, setTranscribing] = useState<boolean>(false);
  const [sttError, setSttError] = useState<string | null>(null);
  // Per-user opt-out + engine choice (Settings → Voice input). Default ON / cloud.
  const voiceInputEnabled = settings?.voice_input_enabled !== false;
  const userEngine = settings?.voice_input_engine ?? 'cloud';
  // STT admin policy (which engines are enabled/allowed) — cached.
  const sttConfigQ = useQuery<SttConfig>({
    queryKey: ['stt-config'],
    queryFn: () => adapter.transcribe.getConfig(),
    staleTime: 60_000,
  });
  const sttEnabled = sttConfigQ.data?.enabled !== false;
  const allowedEngines = sttConfigQ.data?.allowed_engines ?? ['cloud', 'web_speech'];

  const insertTranscript = (text: string): void => {
    const t = text.trim();
    if (!t) return;
    const el = inputRef.current;
    if (!el) { setDraft((d) => (d ? d + ' ' + t : t)); return; }
    const cursor = el.selectionStart ?? draft.length;
    const before = draft.slice(0, cursor);
    const after = draft.slice(cursor);
    const insert = (before.length > 0 && !/\s$/.test(before) ? ' ' : '') + t;
    setDraft(before + insert + after);
    setTimeout(() => {
      const pos = cursor + insert.length;
      el.setSelectionRange(pos, pos);
      el.focus();
    }, 0);
  };

  // STT Stage 3 — browser (Web Speech) engine. onDone fires once per session
  // (manual stop OR auto-end on silence): insert the text + a content-free usage-ping.
  const webspeech = useWebSpeech((r) => {
    if (r.text) insertTranscript(r.text); else setSttError('No speech detected');
    adapter.transcribe.pingUsage({ engine: 'web_speech', duration_ms: r.durationMs, chat_id: chatId });
  });

  // Effective engine: browser only when chosen AND supported here; everything else
  // (on_device until Stage 4, or unsupported browser engine) falls back to cloud.
  const effectiveEngine: 'cloud' | 'web_speech' = (() => {
    const webOk = webspeech.isSupported && allowedEngines.includes('web_speech');
    if (userEngine === 'web_speech' && webOk) return 'web_speech';
    if (allowedEngines.includes('cloud')) return 'cloud';
    if (webOk) return 'web_speech';
    return 'cloud';
  })();
  const micActive = recorder.isRecording || webspeech.isListening;
  const micSupported = effectiveEngine === 'web_speech' ? webspeech.isSupported : recorder.isSupported;

  // Recording elapsed timer — keyed on either engine being active.
  const [recSecs, setRecSecs] = useState<number>(0);
  useEffect(() => {
    if (!micActive) { setRecSecs(0); return; }
    setRecSecs(0);
    const t = window.setInterval(() => setRecSecs((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [micActive]);
  const micErrorNote = recorder.error === 'denied' || webspeech.error === 'denied'
    ? 'Microphone blocked — enable it in your browser settings'
    : recorder.error === 'no_device' ? 'No microphone found'
    : webspeech.error === 'network' ? 'Voice service unavailable (offline?)'
    : sttError;

  const handleMicClick = async (): Promise<void> => {
    setSttError(null);
    // Browser engine — text comes back via the useWebSpeech onDone callback.
    if (effectiveEngine === 'web_speech') {
      if (webspeech.isListening) webspeech.stop(); else webspeech.start();
      return;
    }
    // Cloud engine — record → upload → transcribe → insert.
    if (recorder.isRecording) {
      const clip = await recorder.stop();
      if (!clip) return;
      setTranscribing(true);
      try {
        const text = await adapter.transcribe.transcribe(chatId, clip.blob, { durationMs: clip.durationMs });
        if (text) insertTranscript(text); else setSttError('No speech detected');
      } catch {
        setSttError('Transcription failed');
      } finally {
        setTranscribing(false);
      }
    } else {
      await recorder.start();
    }
  };

  // STT Stage 5 — hands-free continuous dictation (browser engine only). "send"
  // sends the message + re-arms; "stop"/"pause" ends. Text arrives via onCommit.
  const handsFree = useHandsFreeDictation({
    onCommit: (text) => {
      const full = draft.trim() ? `${draft.trim()} ${text}` : text;
      void sendMessage(full);
      adapter.transcribe.pingUsage({ engine: 'web_speech', chat_id: chatId });
    },
  });

  return { handsFree, micErrorNote, micSupported, micActive, voiceInputEnabled, sttEnabled, effectiveEngine, transcribing, recSecs, handleMicClick };
}
