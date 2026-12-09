import { aiApi } from '../api.ts';
import type {
  VoiceProviderCallbacks,
  VoiceProviderStartOptions,
  VoiceSpeechProvider,
} from './types.ts';

interface SpeechRecognitionAlternative {
  transcript: string;
}
interface SpeechRecognitionResult {
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternative;
}
interface SpeechRecognitionEvent extends Event {
  results: {
    length: number;
    [index: number]: SpeechRecognitionResult;
  };
}
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}
interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio backup.'));
    reader.readAsDataURL(blob);
  });
}

export class BrowserSpeechProvider implements VoiceSpeechProvider {
  readonly id = 'browser';
  readonly label = 'Browser Live Speech';
  readonly supportsLiveInterim = true;

  private enableGeminiFallback: boolean;
  private recognition: SpeechRecognitionInstance | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private rafId: number | null = null;
  private backupChunks: Blob[] = [];
  private cancelled = false;

  constructor(enableGeminiFallback = true) {
    this.enableGeminiFallback = enableGeminiFallback;
  }

  isSupported(): boolean {
    return Boolean(getSpeechRecognitionCtor());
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
      // ignore visual meter failure
    }
  }

  async start(
    callbacks: VoiceProviderCallbacks,
    options: VoiceProviderStartOptions,
  ): Promise<void> {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      callbacks.onError('Browser speech recognition is unavailable.');
      return;
    }

    this.cancelled = false;
    this.backupChunks = [];
    callbacks.onStageChange('requesting');

    const hasMedia =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';

    if (hasMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this.mediaStream = stream;
        this.startMeter(stream, callbacks.onAudioLevel);
        if (this.enableGeminiFallback) {
          const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : '';
          const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
          this.mediaRecorder = rec;
          rec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) this.backupChunks.push(ev.data);
          };
          rec.start(250);
        }
      } catch (err: unknown) {
        const domErr = err as { name?: string };
        if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
          callbacks.onStageChange('idle');
          callbacks.onError(
            'Microphone permission was denied. Allow microphone access in browser settings to speak.',
          );
          return;
        }
      }
    }

    const recognition = new Ctor();
    this.recognition = recognition;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = options.language === 'hi' ? 'hi-IN' : 'en-IN';

    let finalStr = '';
    let latestFull = '';
    let speechErrored = false;

    recognition.onresult = (ev) => {
      let interim = '';
      let finals = '';
      for (let i = 0; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) finals += res[0].transcript;
        else interim += res[0].transcript;
      }
      finalStr = finals.trim();
      latestFull = `${finals} ${interim}`.trim();
      callbacks.onInterimTranscript(latestFull);
    };

    recognition.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        callbacks.onError('Microphone access was blocked by the browser.');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        speechErrored = true;
      }
    };

    recognition.onend = async () => {
      this.recognition = null;
      if (this.cancelled) {
        this.cleanupHardware(callbacks.onAudioLevel);
        return;
      }

      const stopBackup = (): Promise<Blob | null> =>
        new Promise((resolve) => {
          const rec = this.mediaRecorder;
          this.mediaRecorder = null;
          if (!rec || rec.state === 'inactive') {
            resolve(
              this.backupChunks.length > 0
                ? new Blob(this.backupChunks, { type: rec?.mimeType || 'audio/webm' })
                : null,
            );
            return;
          }
          rec.onstop = () => {
            resolve(
              this.backupChunks.length > 0
                ? new Blob(this.backupChunks, { type: rec.mimeType || 'audio/webm' })
                : null,
            );
          };
          try {
            rec.stop();
          } catch {
            resolve(null);
          }
        });

      const backupBlob = await stopBackup();
      this.backupChunks = [];
      this.cleanupHardware(callbacks.onAudioLevel);

      const spoken = (finalStr || latestFull).trim();
      if (spoken && !speechErrored) {
        callbacks.onFinalTranscript(spoken);
        return;
      }

      if (this.enableGeminiFallback && backupBlob && backupBlob.size > 1200) {
        callbacks.onStageChange('transcribing');
        try {
          const base64 = await blobToBase64(backupBlob);
          const { transcript } = await aiApi.transcribeAudio(
            base64,
            backupBlob.type || 'audio/webm',
            options.language,
          );
          if (transcript.trim()) {
            callbacks.onFinalTranscript(transcript.trim());
            return;
          }
        } catch (err: unknown) {
          callbacks.onStageChange('idle');
          callbacks.onError(
            err instanceof Error ? err.message : 'Transcription failed. Try typing below.',
          );
          return;
        }
      }

      callbacks.onStageChange('idle');
      callbacks.onError('No speech detected. Tap the microphone and speak clearly.');
    };

    try {
      callbacks.onStageChange('listening');
      recognition.start();
    } catch {
      this.cleanupHardware(callbacks.onAudioLevel);
      callbacks.onStageChange('idle');
      callbacks.onError('Unable to start browser speech recognition.');
    }
  }

  stop(): void {
    try {
      this.recognition?.stop();
    } catch {
      // ignore
    }
  }

  cancel(): void {
    this.cancelled = true;
    try {
      this.recognition?.abort();
    } catch {
      // ignore
    }
    this.recognition = null;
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
    this.backupChunks = [];
    this.cleanupHardware();
  }
}
