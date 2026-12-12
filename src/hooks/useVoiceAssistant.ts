import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  hasSupportedVoiceProvider,
  resolveVoiceProvider,
  type VoiceSpeechProvider,
  type VoiceStage,
} from '../lib/voice/index.ts';
import type { VoiceCaptureMode, VoiceLanguage } from '../shared/types.ts';

export type { VoiceStage };

interface UseVoiceAssistantOptions {
  language: VoiceLanguage;
  captureMode?: VoiceCaptureMode;
  /** Configurable pause threshold in ms (default 3000ms). */
  silenceTimeoutMs?: number;
  onTranscriptReady: (transcript: string) => void | Promise<void>;
}

const DEFAULT_SILENCE_TIMEOUT_MS = 3000;

export function useVoiceAssistant({
  language,
  captureMode = 'auto',
  silenceTimeoutMs = DEFAULT_SILENCE_TIMEOUT_MS,
  onTranscriptReady,
}: UseVoiceAssistantOptions) {
  const [stage, setStage] = useState<VoiceStage>('idle');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [activeEngine, setActiveEngine] = useState<string | null>(null);

  const providerRef = useRef<VoiceSpeechProvider | null>(null);
  const stageRef = useRef<VoiceStage>('idle');
  const onTranscriptRef = useRef(onTranscriptReady);
  const languageRef = useRef(language);
  const captureModeRef = useRef(captureMode);
  const silenceTimeoutRef = useRef(silenceTimeoutMs);
  const sessionTokenRef = useRef(0);
  const completedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  onTranscriptRef.current = onTranscriptReady;
  languageRef.current = language;
  captureModeRef.current = captureMode;
  silenceTimeoutRef.current = silenceTimeoutMs;
  stageRef.current = stage;

  const isVoiceSupported = useMemo(() => hasSupportedVoiceProvider(captureMode), [captureMode]);

  const clearCompletedTimer = useCallback(() => {
    if (completedTimerRef.current !== null) {
      clearTimeout(completedTimerRef.current);
      completedTimerRef.current = null;
    }
  }, []);

  // Live elapsed duration counter while recording
  useEffect(() => {
    if (stage !== 'recording') return;
    const startedAt = Date.now();
    setElapsedSeconds(0);
    const interval = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(interval);
  }, [stage]);

  const cancelListening = useCallback(() => {
    clearCompletedTimer();
    sessionTokenRef.current += 1;
    providerRef.current?.cancel();
    providerRef.current = null;
    setAudioLevel(0);
    setElapsedSeconds(0);
    setLiveTranscript('');
    setStage('idle');
    setActiveEngine(null);
  }, [clearCompletedTimer]);

  const stopListening = useCallback(() => {
    if (providerRef.current && stageRef.current === 'recording') {
      providerRef.current.stop();
    }
  }, []);

  useEffect(() => {
    return () => {
      clearCompletedTimer();
      sessionTokenRef.current += 1;
      providerRef.current?.cancel();
      providerRef.current = null;
    };
  }, [clearCompletedTimer]);

  const startListening = useCallback(async () => {
    // Tapping mic while already recording stops and submits cleanly
    if (stageRef.current === 'recording') {
      providerRef.current?.stop();
      return;
    }
    if (
      stageRef.current === 'requesting' ||
      stageRef.current === 'processing' ||
      stageRef.current === 'transcribing'
    ) {
      return;
    }

    clearCompletedTimer();
    setError(null);
    setLiveTranscript('');
    setAudioLevel(0);
    setElapsedSeconds(0);

    const provider = resolveVoiceProvider(captureModeRef.current);
    if (!provider) {
      setStage('error');
      setError('Voice input is not supported in this browser. Type your command below.');
      return;
    }

    const token = ++sessionTokenRef.current;
    providerRef.current = provider;
    setActiveEngine(provider.id);

    await provider.start(
      {
        onStageChange: (nextStage) => {
          if (sessionTokenRef.current !== token) return;
          setStage(nextStage);
        },
        onInterimTranscript: (text) => {
          if (sessionTokenRef.current !== token) return;
          setLiveTranscript(text);
        },
        onAudioLevel: (level) => {
          if (sessionTokenRef.current !== token) return;
          setAudioLevel(level);
        },
        onError: (msg) => {
          if (sessionTokenRef.current !== token) return;
          providerRef.current = null;
          setAudioLevel(0);
          setError(msg);
          setStage('error');
        },
        onFinalTranscript: async (spokenText) => {
          if (sessionTokenRef.current !== token) return;
          providerRef.current = null;
          setAudioLevel(0);
          setLiveTranscript(spokenText);
          setStage('processing');
          try {
            await onTranscriptRef.current(spokenText);
            if (sessionTokenRef.current !== token) return;
            setStage('completed');
            completedTimerRef.current = setTimeout(() => {
              if (sessionTokenRef.current === token) {
                setStage('idle');
                setLiveTranscript('');
              }
            }, 1200);
          } catch (err: unknown) {
            if (sessionTokenRef.current !== token) return;
            setError(
              err instanceof Error ? err.message : 'Could not process voice command.',
            );
            setStage('error');
          }
        },
      },
      {
        language: languageRef.current,
        silenceTimeoutMs: silenceTimeoutRef.current,
      },
    );
  }, [clearCompletedTimer]);

  const dismissError = useCallback(() => {
    setError(null);
    if (stageRef.current === 'error') {
      setStage('idle');
    }
  }, []);

  const isListening = stage === 'requesting' || stage === 'recording';
  const isRecording = stage === 'recording';
  const isBusy = stage === 'processing' || stage === 'transcribing';

  return useMemo(
    () => ({
      stage,
      isListening,
      isRecording,
      isBusy,
      isVoiceSupported,
      activeEngine,
      liveTranscript,
      audioLevel,
      elapsedSeconds,
      error,
      setError,
      dismissError,
      startListening,
      stopListening,
      cancelListening,
    }),
    [
      stage,
      isListening,
      isRecording,
      isBusy,
      isVoiceSupported,
      activeEngine,
      liveTranscript,
      audioLevel,
      elapsedSeconds,
      error,
      dismissError,
      startListening,
      stopListening,
      cancelListening,
    ],
  );
}
