/**
 * STT Stage 5 — useHandsFreeDictation (Step 5.1)
 *
 * Voice-command continuous dictation built on the Web Speech API. Enable → speak
 * → say "send" (the message is sent + recording re-arms) → speak → "send" → … ;
 * say "stop"/"pause" to end. Entirely hands-free.
 *
 * Trailing-keyword detection on FINAL results only (interim never triggers a
 * command). After a "send", the recognition session is restarted so the next
 * message starts from a clean buffer. Auto-restarts on the API's silence-`onend`
 * while still active, so a pause in speech doesn't end the session.
 *
 * Browser-only (Web Speech); unsupported in Firefox.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebSpeechError } from './useWebSpeech.js';

interface SRAlternative { transcript: string }
interface SRResult { isFinal: boolean; 0: SRAlternative }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SRecognition {
  lang: string; continuous: boolean; interimResults: boolean;
  start: () => void; stop: () => void; abort: () => void;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type SRecognitionCtor = new () => SRecognition;

function getCtor(): SRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SRecognitionCtor; webkitSpeechRecognition?: SRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const DEFAULT_SEND_WORDS = ['send'];
const DEFAULT_STOP_WORDS = ['stop', 'pause'];

export interface HandsFreeDictation {
  isSupported: boolean;
  isActive: boolean;
  interim: string;
  error: WebSpeechError | null;
  start: () => void;
  stop: () => void;
}

export function useHandsFreeDictation(opts: {
  onCommit: (text: string) => void;
  sendWords?: string[];
  stopWords?: string[];
}): HandsFreeDictation {
  const [isActive, setIsActive] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<WebSpeechError | null>(null);

  const recRef = useRef<SRecognition | null>(null);
  const activeRef = useRef(false);
  const onCommitRef = useRef(opts.onCommit);
  onCommitRef.current = opts.onCommit;
  const sendWords = (opts.sendWords ?? DEFAULT_SEND_WORDS).map((w) => w.toLowerCase());
  const stopWords = (opts.stopWords ?? DEFAULT_STOP_WORDS).map((w) => w.toLowerCase());
  const sendRef = useRef(sendWords); sendRef.current = sendWords;
  const stopRef = useRef(stopWords); stopRef.current = stopWords;

  const isSupported = getCtor() !== null;

  const makeRec = useCallback((): SRecognition | null => {
    const Ctor = getCtor();
    if (!Ctor) return null;
    const rec = new Ctor();
    rec.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (e) => {
      let finalText = '';
      let interimText = '';
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript + ' ';
        else interimText += r[0].transcript;
      }
      setInterim(interimText);
      const cleaned = finalText.trim();
      if (!cleaned) return;
      const words = cleaned.split(/\s+/);
      const last = (words[words.length - 1] ?? '').toLowerCase().replace(/[^a-z]/g, '');
      if (sendRef.current.includes(last)) {
        const msg = words.slice(0, -1).join(' ').trim();
        if (msg) onCommitRef.current(msg);
        setInterim('');
        // Restart for a clean buffer; activeRef stays true so onend re-arms.
        try { rec.stop(); } catch { /* onend handles restart */ }
      } else if (stopRef.current.includes(last)) {
        activeRef.current = false;
        setInterim('');
        try { rec.stop(); } catch { /* onend ends */ }
      }
    };

    rec.onerror = (ev) => {
      const code = ev.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        activeRef.current = false;
        setError('denied');
      } else if (code === 'network') {
        setError('network');
      } else if (code !== 'no-speech' && code !== 'aborted') {
        setError('error');
      }
    };

    rec.onend = () => {
      recRef.current = null;
      if (activeRef.current) {
        // Silence auto-end OR our post-commit restart → re-arm with a fresh session.
        const next = makeRec();
        if (next) { recRef.current = next; try { next.start(); } catch { activeRef.current = false; setIsActive(false); } }
      } else {
        setIsActive(false);
        setInterim('');
      }
    };

    return rec;
  }, []);

  const start = useCallback(() => {
    setError(null);
    if (!isSupported) { setError('unsupported'); return; }
    if (activeRef.current) return;
    const rec = makeRec();
    if (!rec) { setError('unsupported'); return; }
    activeRef.current = true;
    recRef.current = rec;
    setIsActive(true);
    try { rec.start(); } catch { activeRef.current = false; setIsActive(false); setError('error'); }
  }, [isSupported, makeRec]);

  const stop = useCallback(() => {
    activeRef.current = false;
    const rec = recRef.current;
    if (rec) { try { rec.stop(); } catch { /* onend ends */ } }
    else { setIsActive(false); setInterim(''); }
  }, []);

  // Clean up on unmount.
  useEffect(() => () => { activeRef.current = false; try { recRef.current?.abort(); } catch { /* noop */ } }, []);

  return { isSupported, isActive, interim, error, start, stop };
}
