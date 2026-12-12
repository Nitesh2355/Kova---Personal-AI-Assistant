import type { VoiceLanguage } from '../../shared/types.ts';

export type VoiceStage =
  | 'idle'
  | 'requesting'
  | 'recording'
  | 'processing'
  | 'transcribing'
  | 'completed'
  | 'error';

export interface VoiceProviderCallbacks {
  onStageChange: (stage: VoiceStage) => void;
  onInterimTranscript: (text: string) => void;
  onAudioLevel: (level: number) => void;
  onFinalTranscript: (text: string) => void;
  onError: (message: string) => void;
}

export interface VoiceProviderStartOptions {
  language: VoiceLanguage;
  /**
   * Configurable pause duration (ms) after speech before automatically finalizing.
   * Defaults to 3000ms so natural pauses between words and sentences never cut off speech.
   * Set to 0 to require manual Stop button tap (up to maxDurationMs).
   */
  silenceTimeoutMs?: number;
  /**
   * Maximum time (ms) to wait if the user has not started speaking yet.
   * Defaults to 15000ms.
   */
  initialNoSpeechTimeoutMs?: number;
  /**
   * Hard safety cap on a single continuous recording (ms).
   * Defaults to 120000ms (2 minutes).
   */
  maxDurationMs?: number;
}

/**
 * Modular continuous speech-to-text provider contract.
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
