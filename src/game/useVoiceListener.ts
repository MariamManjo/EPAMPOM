import { useCallback, useEffect, useRef, useState } from 'react';
import type { GamePhase, QuizQuestion } from '../shared/gameData';
import { type ParsedSpeechCommand, parseSpokenInput } from './audioEngine';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
  resultIndex: number;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export type MicStatus = 'idle' | 'listening' | 'denied' | 'unavailable';

interface UseVoiceListenerOptions {
  enabled: boolean;
  isHostSpeaking: boolean;
  phase: GamePhase;
  question: QuizQuestion | null;
  onCommand: (cmd: ParsedSpeechCommand, rawTranscript: string) => void;
  onSilenceTimeout: () => void;
}

export function useVoiceListener({
  enabled,
  isHostSpeaking,
  phase,
  question,
  onCommand,
  onSilenceTimeout,
}: UseVoiceListenerOptions) {
  const [micStatus, setMicStatus] = useState<MicStatus>('idle');
  const [lastHeard, setLastHeard] = useState<string>('');

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const activeRef = useRef(false);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;
  const onSilenceRef = useRef(onSilenceTimeout);
  onSilenceRef.current = onSilenceTimeout;
  const questionRef = useRef(question);
  questionRef.current = question;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const getCtor = useCallback((): SpeechRecognitionCtor | null => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  }, []);

  const stopListening = useCallback(() => {
    activeRef.current = false;
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.abort();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }
    setMicStatus((prev) => (prev === 'denied' || prev === 'unavailable' ? prev : 'idle'));
  }, []);

  const resetSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    if (phaseRef.current === 'listening' || phaseRef.current === 'confirming') {
      silenceTimerRef.current = setTimeout(() => {
        if (activeRef.current) {
          onSilenceRef.current();
        }
      }, 9000);
    }
  }, []);

  useEffect(() => {
    const shouldListen =
      enabled &&
      !isHostSpeaking &&
      (phase === 'listening' || phase === 'confirming' || phase === 'failed' || phase === 'victory');

    if (!shouldListen) {
      stopListening();
      return;
    }

    const Ctor = getCtor();
    if (!Ctor) {
      setMicStatus('unavailable');
      return;
    }

    // Echo guard: wait 260ms after host speech finishes before opening mic
    const startDelay = setTimeout(() => {
      if (activeRef.current) return;
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.maxAlternatives = 3;

      activeRef.current = true;
      recognitionRef.current = rec;
      setMicStatus('listening');
      resetSilenceTimer();

      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (!res.isFinal) continue;
          const alt = res[0];
          const transcript = alt.transcript.trim();
          const confidence = alt.confidence ?? 1;
          setLastHeard(transcript);

          // Low confidence guard: ignore noise without counting as wrong
          if (confidence > 0 && confidence < 0.42) {
            resetSilenceTimer();
            continue;
          }

          const parsePhase =
            phaseRef.current === 'confirming'
              ? 'confirming'
              : phaseRef.current === 'failed'
                ? 'failed'
                : phaseRef.current === 'victory'
                  ? 'victory'
                  : 'listening';

          const cmd = parseSpokenInput(transcript, questionRef.current, parsePhase);
          if (cmd.kind !== 'unknown') {
            if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
            onCommandRef.current(cmd, transcript);
            return;
          }
          // Unrelated speech: keep waiting patiently without failing
          resetSilenceTimer();
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          activeRef.current = false;
          setMicStatus('denied');
          return;
        }
        if (ev.error === 'audio-capture') {
          activeRef.current = false;
          setMicStatus('unavailable');
          return;
        }
      };

      rec.onend = () => {
        if (!activeRef.current) return;
        // Auto-restart continuous listening if still in valid listening phase
        try {
          rec.start();
        } catch {
          // Ignore rapid restart error
        }
      };

      try {
        rec.start();
      } catch {
        setMicStatus('unavailable');
      }
    }, 260);

    return () => {
      clearTimeout(startDelay);
      stopListening();
    };
  }, [enabled, isHostSpeaking, phase, getCtor, stopListening, resetSilenceTimer]);

  return { micStatus, lastHeard };
}
