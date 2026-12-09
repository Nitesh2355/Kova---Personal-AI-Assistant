import { useCallback, useEffect, useRef, useState } from 'react';
import {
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
  const onTranscriptRef = useRef(onTranscriptReady);
  onTranscriptRef.current = onTranscriptReady;

  const resolvedPreview = resolveVoiceProvider(captureMode);
  const isVoiceSupported = Boolean(resolvedPreview);

  const cancelListening = useCallback(() => {
    activeProviderRef.current?.cancel();
    activeProviderRef.current = null;
    setStage('idle');
    setLiveTranscript('');
    setAudioLevel(0);
    setActiveProviderId(null);
  }, []);

  const stopListening = useCallback(() => {
    activeProviderRef.current?.stop();
  }, []);

  useEffect(() => {
    return () => {
      activeProviderRef.current?.cancel();
      activeProviderRef.current = null;
    };
  }, []);

  const startListening = useCallback(async () => {
    if (stage !== 'idle') {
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

    setError(null);
    setLiveTranscript('');
    activeProviderRef.current = provider;
    setActiveProviderId(provider.id);

    await provider.start(
      {
        onStageChange: (nextStage) => {
          setStage(nextStage);
          if (nextStage === 'idle') {
            activeProviderRef.current = null;
            setActiveProviderId(null);
          }
        },
        onInterimTranscript: (text) => {
          setLiveTranscript(text);
        },
        onAudioLevel: (lvl) => {
          setAudioLevel(lvl);
        },
        onError: (msg) => {
          setError(msg);
          setStage('idle');
          activeProviderRef.current = null;
          setActiveProviderId(null);
        },
        onFinalTranscript: async (finalText) => {
          setLiveTranscript(finalText);
          setStage('interpreting');
          try {
            await onTranscriptRef.current(finalText);
          } finally {
            setStage('idle');
            activeProviderRef.current = null;
            setActiveProviderId(null);
          }
        },
      },
      { language },
    );
  }, [captureMode, language, stage, stopListening]);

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
