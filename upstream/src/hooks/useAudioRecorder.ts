/**
 * STT Stage 1 — useAudioRecorder (Step 1.3)
 *
 * Spec: docs/specs/stages/2026-06-23-stt-stage-1-cloud-mvp.md
 *
 * Tap-to-toggle microphone capture for the chat composer. start() opens the
 * mic and records; stop() ends the clip and returns { blob, durationMs } for
 * upload to /api/v2/transcribe. Picks a MediaRecorder MIME the browser supports
 * (webm/opus on Chrome/Firefox, mp4/AAC on Safari) and always releases the mic
 * track on stop/cancel so the browser "recording" indicator clears.
 */
import { useCallback, useRef, useState } from 'react';

export type AudioRecorderError = 'unsupported' | 'denied' | 'no_device' | 'error';

export interface RecordedClip {
  blob: Blob;
  durationMs: number;
}

export interface AudioRecorder {
  isRecording: boolean;
  isSupported: boolean;
  error: AudioRecorderError | null;
  start: () => Promise<void>;
  stop: () => Promise<RecordedClip | null>;
  cancel: () => void;
}

const MIME_PREFS = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'] as const;

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return MIME_PREFS.find((t) => MediaRecorder.isTypeSupported(t));
}

export function useAudioRecorder(): AudioRecorder {
  const [isRecording, setIsRecording] = useState(false);
  const [error, setError] = useState<AudioRecorderError | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef<number>(0);

  const isSupported =
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== 'undefined';

  const cleanup = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
  }, []);

  const start = useCallback(async () => {
    setError(null);
    if (!isSupported) { setError('unsupported'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      streamRef.current = stream;
      const mimeType = pickMime();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorderRef.current = rec;
      startedAtRef.current = Date.now();
      rec.start();
      setIsRecording(true);
    } catch (e) {
      const name = (e as DOMException)?.name;
      setError(name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' ? 'no_device' : 'error');
      cleanup();
    }
  }, [isSupported, cleanup]);

  const stop = useCallback((): Promise<RecordedClip | null> => {
    return new Promise((resolve) => {
      const rec = recorderRef.current;
      if (!rec || rec.state === 'inactive') { setIsRecording(false); cleanup(); resolve(null); return; }
      const durationMs = Date.now() - startedAtRef.current;
      rec.onstop = () => {
        const type = rec.mimeType || pickMime() || 'audio/webm';
        const blob = chunksRef.current.length ? new Blob(chunksRef.current, { type }) : null;
        setIsRecording(false);
        cleanup();
        resolve(blob ? { blob, durationMs } : null);
      };
      try { rec.stop(); } catch { setIsRecording(false); cleanup(); resolve(null); }
    });
  }, [cleanup]);

  const cancel = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') { rec.onstop = null; try { rec.stop(); } catch { /* noop */ } }
    setIsRecording(false);
    cleanup();
  }, [cleanup]);

  return { isRecording, isSupported, error, start, stop, cancel };
}
