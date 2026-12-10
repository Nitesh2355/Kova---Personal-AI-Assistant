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
  captureMode: VoiceCaptureMode;
  onTranscriptReady: (transcript: string) => Promise<void> | void;
}

export function useVoiceAssistant({
  language,
  captureMode,
  onTranscriptReady,
}: UseVoiceAssistantOptions) {
  const [stage, setStage] = useState<VoiceStage>('idle');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);

  const activeProviderRef = useRef<VoiceSpeechProvider | null>(null);
  const stageRef = useRef<VoiceStage>('idle');
  stageRef.current = stage;
  const sessionSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const onTranscriptRef = useRef(onTranscriptReady);
  onTranscriptRef.current = onTranscriptReady;

  const isVoiceSupported = useMemo(() => hasSupportedVoiceProvider(captureMode), [captureMode]);

  const cancelListening = useCallback(() => {
    sessionSeqRef.current++;
    activeProviderRef.current?.cancel();
    activeProviderRef.current = null;
    if (!mountedRef.current) return;
    setStage('idle');
    setLiveTranscript('');
    setAudioLevel(0);
    setActiveProviderId(null);
  }, []);

  const stopListening = useCallback(() => {
    activeProviderRef.current?.stop();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionSeqRef.current++;
      activeProviderRef.current?.cancel();
      activeProviderRef.current = null;
    };
  }, []);

  const startListening = useCallback(async () => {
    if (stageRef.current !== 'idle') {
      stopListening();
      return;
    }

    const provider = resolveVoiceProvider(captureMode);
    if (!provider) {
      setError(
        'This browser does not support microphone voice capture. Type your natural command below in English, Hindi, or Hinglish.',
      );
      return;
    }

    const sessionId = ++sessionSeqRef.current;
    let finalHandled = false;
    const isCurrent = () => mountedRef.current && sessionSeqRef.current === sessionId;

    setError(null);
    setLiveTranscript('');
    activeProviderRef.current = provider;
    setActiveProviderId(provider.id);

    await provider.start(
      {
        onStageChange: (nextStage) => {
          if (!isCurrent()) return;
          setStage(nextStage);
          if (nextStage === 'idle') {
            activeProviderRef.current = null;
            setActiveProviderId(null);
          }
        },
        onInterimTranscript: (text) => {
          if (!isCurrent()) return;
          setLiveTranscript(text);
        },
        onAudioLevel: (lvl) => {
          if (!isCurrent()) return;
          setAudioLevel(lvl);
        },
        onError: (msg) => {
          if (!isCurrent()) return;
          setError(msg);
          setStage('idle');
          activeProviderRef.current = null;
          setActiveProviderId(null);
        },
        onFinalTranscript: async (finalText) => {
          if (!isCurrent() || finalHandled) return;
          finalHandled = true;
          setLiveTranscript(finalText);
          setStage('interpreting');
          try {
            await onTranscriptRef.current(finalText);
          } finally {
            if (isCurrent()) {
              setStage('idle');
              activeProviderRef.current = null;
              setActiveProviderId(null);
            }
          }
        },
      },
      { language },
    );
  }, [captureMode, language, stopListening]);

  return {
    stage,
    isListening: stage === 'listening' || stage === 'requesting',
    isBusy: stage === 'transcribing' || stage === 'interpreting',
    liveTranscript,
    audioLevel,
    error,
    setError,
    isVoiceSupported,
    activeEngine: activeProviderId,
    startListening,
    stopListening,
    cancelListening,
  };
}
