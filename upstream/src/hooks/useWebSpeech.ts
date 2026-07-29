/**
 * STT Stage 3 — useWebSpeech (Step 3.1)
 *
 * Browser-native dictation via the Web Speech API (SpeechRecognition /
 * webkitSpeechRecognition). Tap-to-toggle. Unlike the cloud recorder there is no
 * audio blob — the browser returns text directly (on Chrome that means Google's
 * servers; on Safari Apple's; unsupported in Firefox).
 *
 * Delivery model: the accumulated final transcript + elapsed duration are handed
 * to `onDone` exactly once per session — fired on manual stop() AND on the API's
 * auto-`onend` (it stops itself after silence). The composer inserts the text and
 * fires the content-free usage-ping from onDone.
 */
import { useCallback, useRef, useState } from 'react';

export type WebSpeechError = 'unsupported' | 'denied' | 'no_speech' | 'network' | 'error';
export interface WebSpeechResult { text: string; durationMs: number }

export interface WebSpeech {
  isSupported: boolean;
  isListening: boolean;
  error: WebSpeechError | null;
  start: () => void;
  stop: () => void;
}

// Minimal typing for the non-standard SpeechRecognition API (avoids DOM-lib
// version coupling; webkitSpeechRecognition isn't on the Window type).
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

/** True when this browser supports the Web Speech API (for gating the engine
 *  selector + composer dispatch). False in Firefox and non-secure contexts. */
export function isWebSpeechSupported(): boolean {
  return getCtor() !== null;
}

export function useWebSpeech(onDone: (r: WebSpeechResult) => void): WebSpeech {
  const [isListening, setIsListening] = useState(false);
  const [error, setError] = useState<WebSpeechError | null>(null);
  const recRef = useRef<SRecognition | null>(null);
  const finalRef = useRef<string>('');
  const startedAtRef = useRef<number>(0);
  const doneFiredRef = useRef<boolean>(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const isSupported = getCtor() !== null;

  const start = useCallback(() => {
    setError(null);
    const Ctor = getCtor();
    if (!Ctor) { setError('unsupported'); return; }
    try {
      const rec = new Ctor();
      rec.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      finalRef.current = '';
      doneFiredRef.current = false;
      startedAtRef.current = Date.now();
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) finalRef.current += res[0].transcript;
        }
      };
      rec.onerror = (ev) => {
        const code = ev.error;
        setError(
          code === 'not-allowed' || code === 'service-not-allowed' ? 'denied'
          : code === 'no-speech' ? 'no_speech'
          : code === 'network' ? 'network' : 'error',
        );
      };
      rec.onend = () => {
        setIsListening(false);
        recRef.current = null;
        if (!doneFiredRef.current) {
          doneFiredRef.current = true;
          onDoneRef.current({ text: finalRef.current.trim(), durationMs: Date.now() - startedAtRef.current });
        }
      };
      recRef.current = rec;
      rec.start();
      setIsListening(true);
    } catch {
      setError('error');
      setIsListening(false);
    }
  }, []);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (rec) { try { rec.stop(); } catch { /* onend still fires */ } }
    else setIsListening(false);
  }, []);

  return { isSupported, isListening, error, start, stop };
}
