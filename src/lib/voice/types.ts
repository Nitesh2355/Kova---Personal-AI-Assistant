import type { VoiceLanguage } from '../../shared/types.ts';

export type VoiceStage = 'idle' | 'requesting' | 'listening' | 'transcribing' | 'interpreting';

export interface VoiceProviderCallbacks {
  onStageChange: (stage: VoiceStage) => void;
  onInterimTranscript: (text: string) => void;
  onAudioLevel: (level: number) => void;
  onFinalTranscript: (text: string) => void;
  onError: (message: string) => void;
}

export interface VoiceProviderStartOptions {
  language: VoiceLanguage;
}

/**
 * Modular speech-to-text provider contract.
 * Implement this interface to plug in any future voice/STT provider without changing UI or NLU code.
 */
export interface VoiceSpeechProvider {
  readonly id: string;
  readonly label: string;
  readonly supportsLiveInterim: boolean;
  isSupported(): boolean;
  start(callbacks: VoiceProviderCallbacks, options: VoiceProviderStartOptions): Promise<void>;
  stop(): void;
  cancel(): void;
}
