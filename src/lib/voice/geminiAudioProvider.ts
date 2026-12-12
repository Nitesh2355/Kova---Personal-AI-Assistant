import { aiApi } from '../api.ts';
import {
  blobToBase64,
  pickSupportedAudioMimeType,
  startAudioLevelMeter,
  stopMediaStream,
  type AudioLevelMeterHandle,
} from './audioUtils.ts';
import type {
  VoiceProviderCallbacks,
  VoiceProviderStartOptions,
  VoiceSpeechProvider,
} from './types.ts';

export function hasGeminiAudioSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

const DEFAULT_SILENCE_TIMEOUT_MS = 3000;
const DEFAULT_INITIAL_NO_SPEECH_MS = 15_000;
const DEFAULT_MAX_RECORDING_MS = 120_000;
const MIN_RECORDING_BEFORE_SILENCE_STOP_MS = 1800;
const SPEECH_LEVEL_THRESHOLD = 0.085;
const MAX_AUDIO_BLOB_BYTES = Math.floor(2.6 * 1024 * 1024);

/**
 * Continuous MediaRecorder speech capture provider with Web Audio VAD:
 * - Collects all chunks safely without losing earlier audio
 * - Supports English, Hindi, and Hinglish via backend AI transcription
 * - Tolerates natural pauses (configurable 2-3s+ silence threshold after speech begins)
 * - Prevents duplicate transcription submissions via single-flight finalization guard
 */
export class GeminiAudioSpeechProvider implements VoiceSpeechProvider {
  readonly id = 'gemini_audio';
  readonly label = 'Multilingual Audio Recorder';
  readonly supportsLiveInterim = false;

  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private meter: AudioLevelMeterHandle | null = null;
  private maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  private initialNoSpeechTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private chunks: Blob[] = [];
  private cancelled = false;
  private stopRequested = false;
  private submitted = false;
  private startedAt = 0;
  private speechDetected = false;

  isSupported(): boolean {
    return hasGeminiAudioSupport();
  }

  private clearTimers(): void {
    if (this.maxDurationTimer !== null) {
      clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
    if (this.initialNoSpeechTimer !== null) {
      clearTimeout(this.initialNoSpeechTimer);
      this.initialNoSpeechTimer = null;
    }
    if (this.silenceTimer !== null) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private cleanupHardware(onAudioLevel?: (level: number) => void): void {
    this.clearTimers();
    if (this.meter) {
      this.meter.stop();
      this.meter = null;
    } else {
      onAudioLevel?.(0);
    }
    stopMediaStream(this.mediaStream);
    this.mediaStream = null;
  }

  async start(
    callbacks: VoiceProviderCallbacks,
    options: VoiceProviderStartOptions,
  ): Promise<void> {
    if (!this.isSupported()) {
      callbacks.onStageChange('error');
      callbacks.onError(
        'Microphone recording is not available in this browser. Type your command below.',
      );
      return;
    }

    this.cancelled = false;
    this.stopRequested = false;
    this.submitted = false;
    this.speechDetected = false;
    this.chunks = [];
    callbacks.onStageChange('requesting');

    const silenceTimeoutMs = options.silenceTimeoutMs ?? DEFAULT_SILENCE_TIMEOUT_MS;
    const initialNoSpeechMs = options.initialNoSpeechTimeoutMs ?? DEFAULT_INITIAL_NO_SPEECH_MS;
    const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_RECORDING_MS;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.cancelled) {
        stopMediaStream(stream);
        return;
      }
      this.mediaStream = stream;
      this.startedAt = Date.now();

      this.meter = startAudioLevelMeter(stream, (level) => {
        callbacks.onAudioLevel(level);
        if (this.cancelled || this.stopRequested) return;

        if (level >= SPEECH_LEVEL_THRESHOLD) {
          this.speechDetected = true;
          if (this.initialNoSpeechTimer !== null) {
            clearTimeout(this.initialNoSpeechTimer);
            this.initialNoSpeechTimer = null;
          }
          if (this.silenceTimer !== null) {
            clearTimeout(this.silenceTimer);
            this.silenceTimer = null;
          }
        } else if (
          this.speechDetected &&
          silenceTimeoutMs > 0 &&
          this.silenceTimer === null &&
          Date.now() - this.startedAt >= MIN_RECORDING_BEFORE_SILENCE_STOP_MS
        ) {
          this.silenceTimer = setTimeout(() => {
            this.silenceTimer = null;
            if (!this.cancelled && !this.stopRequested) {
              this.stop();
            }
          }, silenceTimeoutMs);
        }
      });

      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 48_000 })
        : new MediaRecorder(stream);
      this.mediaRecorder = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.chunks.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (this.submitted) return;
        this.submitted = true;

        this.cleanupHardware(callbacks.onAudioLevel);
        this.mediaRecorder = null;
        if (this.cancelled) return;

        callbacks.onStageChange('processing');

        const collected = this.chunks;
        this.chunks = [];
        const actualMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(collected, { type: actualMime });

        if (blob.size < 400) {
          callbacks.onStageChange('error');
          callbacks.onError('Recording was too short. Speak clearly and tap stop when finished.');
          return;
        }

        if (blob.size > MAX_AUDIO_BLOB_BYTES) {
          callbacks.onStageChange('error');
          callbacks.onError(
            'Recording was too long for voice upload. Keep recordings under 2 minutes.',
          );
          return;
        }

        callbacks.onStageChange('transcribing');
        try {
          const base64 = await blobToBase64(blob);
          if (this.cancelled) return;
          const { transcript } = await aiApi.transcribeAudio(base64, actualMime, options.language);
          if (this.cancelled) return;
          if (!transcript.trim()) {
            callbacks.onStageChange('error');
            callbacks.onError('Could not catch any words. Try speaking again or type below.');
            return;
          }
          callbacks.onFinalTranscript(transcript.trim());
        } catch (err: unknown) {
          if (this.cancelled) return;
          callbacks.onStageChange('error');
          callbacks.onError(
            err instanceof Error
              ? err.message
              : 'Audio transcription failed. Check your connection or type below.',
          );
        }
      };

      callbacks.onStageChange('recording');
      recorder.start(500);

      if (initialNoSpeechMs > 0) {
        this.initialNoSpeechTimer = setTimeout(() => {
          if (!this.speechDetected && !this.cancelled && !this.stopRequested) {
            this.stop();
          }
        }, initialNoSpeechMs);
      }

      if (maxDurationMs > 0) {
        this.maxDurationTimer = setTimeout(() => {
          this.stop();
        }, maxDurationMs);
      }
    } catch (err: unknown) {
      this.cleanupHardware(callbacks.onAudioLevel);
      callbacks.onStageChange('error');
      const domErr = err as { name?: string };
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
        callbacks.onError(
          'Microphone permission was denied. Allow microphone access in browser settings to speak.',
        );
      } else {
        callbacks.onError('Could not access microphone. Check your device audio settings.');
      }
    }
  }

  stop(): void {
    if (this.stopRequested || this.cancelled) return;
    this.stopRequested = true;
    this.clearTimers();
    try {
      if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
        this.mediaRecorder.stop();
      }
    } catch {
      // ignore
    }
  }

  cancel(): void {
    this.cancelled = true;
    this.stopRequested = true;
    this.submitted = true;
    this.clearTimers();
    try {
      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.ondataavailable = null;
        this.mediaRecorder.onstop = null;
        this.mediaRecorder.stop();
      }
    } catch {
      // ignore
    }
    this.mediaRecorder = null;
    this.chunks = [];
    this.cleanupHardware();
  }
}
