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

const MAX_RECORDING_MS = 90_000;
const MAX_AUDIO_BLOB_BYTES = Math.floor(2.6 * 1024 * 1024);

export class GeminiAudioSpeechProvider implements VoiceSpeechProvider {
  readonly id = 'gemini_audio';
  readonly label = 'Gemini Multilingual Audio';
  readonly supportsLiveInterim = false;

  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private meter: AudioLevelMeterHandle | null = null;
  private maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  private chunks: Blob[] = [];
  private cancelled = false;

  isSupported(): boolean {
    return hasGeminiAudioSupport();
  }

  private clearDurationTimer(): void {
    if (this.maxDurationTimer !== null) {
      clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
  }

  private cleanupHardware(onAudioLevel?: (level: number) => void): void {
    this.clearDurationTimer();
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
      callbacks.onError(
        'Microphone recording is not available in this browser. Type your natural command below.',
      );
      return;
    }

    this.cancelled = false;
    this.chunks = [];
    callbacks.onStageChange('requesting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.cancelled) {
        stopMediaStream(stream);
        return;
      }
      this.mediaStream = stream;
      this.meter = startAudioLevelMeter(stream, callbacks.onAudioLevel);

      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 48_000 })
        : new MediaRecorder(stream);
      this.mediaRecorder = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        this.cleanupHardware(callbacks.onAudioLevel);
        this.mediaRecorder = null;
        if (this.cancelled) return;

        const collected = this.chunks;
        this.chunks = [];
        const actualMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(collected, { type: actualMime });

        if (blob.size < 400) {
          callbacks.onStageChange('idle');
          callbacks.onError('Recording was too short. Speak clearly and tap stop when finished.');
          return;
        }

        if (blob.size > MAX_AUDIO_BLOB_BYTES) {
          callbacks.onStageChange('idle');
          callbacks.onError(
            'Recording was too long for voice upload. Keep voice commands under 90 seconds.',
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
            callbacks.onStageChange('idle');
            callbacks.onError('Could not catch any words. Try speaking again or type below.');
            return;
          }
          callbacks.onFinalTranscript(transcript.trim());
        } catch (err: unknown) {
          if (this.cancelled) return;
          callbacks.onStageChange('idle');
          callbacks.onError(
            err instanceof Error
              ? err.message
              : 'Audio transcription failed. Check your connection or type below.',
          );
        }
      };

      callbacks.onStageChange('listening');
      recorder.start(250);
      this.maxDurationTimer = setTimeout(() => {
        this.stop();
      }, MAX_RECORDING_MS);
    } catch (err: unknown) {
      this.cleanupHardware(callbacks.onAudioLevel);
      callbacks.onStageChange('idle');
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
    this.clearDurationTimer();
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
    this.clearDurationTimer();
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
