import { aiApi } from '../api.ts';
import type {
  VoiceProviderCallbacks,
  VoiceProviderStartOptions,
  VoiceSpeechProvider,
} from './types.ts';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export class GeminiAudioSpeechProvider implements VoiceSpeechProvider {
  readonly id = 'gemini_audio';
  readonly label = 'Gemini Multilingual Audio';
  readonly supportsLiveInterim = false;

  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private rafId: number | null = null;
  private chunks: Blob[] = [];
  private cancelled = false;

  isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  private cleanupHardware(onAudioLevel?: (level: number) => void): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    onAudioLevel?.(0);
  }

  private startMeter(stream: MediaStream, onAudioLevel: (level: number) => void): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.audioCtx = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i];
        onAudioLevel(Math.min(1, (sum / buffer.length / 255) * 2.4));
        this.rafId = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Meter is visual enhancement only
    }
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
      this.mediaStream = stream;
      this.startMeter(stream, callbacks.onAudioLevel);

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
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

        callbacks.onStageChange('transcribing');
        try {
          const base64 = await blobToBase64(blob);
          const { transcript } = await aiApi.transcribeAudio(base64, actualMime, options.language);
          if (!transcript.trim()) {
            callbacks.onStageChange('idle');
            callbacks.onError('Could not catch any words. Try speaking again or type below.');
            return;
          }
          callbacks.onFinalTranscript(transcript.trim());
        } catch (err: unknown) {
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
