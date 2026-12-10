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

export function hasBrowserSpeechSupport(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export class BrowserSpeechProvider implements VoiceSpeechProvider {
  readonly id = 'browser';
  readonly label = 'Browser Live Speech';
  readonly supportsLiveInterim = true;

  private enableGeminiFallback: boolean;
  private recognition: SpeechRecognitionInstance | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private meter: AudioLevelMeterHandle | null = null;
  private backupChunks: Blob[] = [];
  private cancelled = false;

  constructor(enableGeminiFallback = true) {
    this.enableGeminiFallback = enableGeminiFallback;
  }

  isSupported(): boolean {
    return hasBrowserSpeechSupport();
  }

  private cleanupHardware(onAudioLevel?: (level: number) => void): void {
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
        if (this.cancelled) {
          stopMediaStream(stream);
          return;
        }
        this.mediaStream = stream;
        this.meter = startAudioLevelMeter(stream, callbacks.onAudioLevel);
        if (this.enableGeminiFallback) {
          const mime = pickSupportedAudioMimeType();
          const rec = mime
            ? new MediaRecorder(stream, { mimeType: mime })
            : new MediaRecorder(stream);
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

    if (this.cancelled) {
      this.cleanupHardware(callbacks.onAudioLevel);
      return;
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

      if (this.cancelled) return;

      const spoken = (finalStr || latestFull).trim();
      if (spoken && !speechErrored) {
        callbacks.onFinalTranscript(spoken);
        return;
      }

      if (this.enableGeminiFallback && backupBlob && backupBlob.size > 1200) {
        callbacks.onStageChange('transcribing');
        try {
          const base64 = await blobToBase64(backupBlob);
          if (this.cancelled) return;
          const { transcript } = await aiApi.transcribeAudio(
            base64,
            backupBlob.type || 'audio/webm',
            options.language,
          );
          if (this.cancelled) return;
          if (transcript.trim()) {
            callbacks.onFinalTranscript(transcript.trim());
            return;
          }
        } catch (err: unknown) {
          if (this.cancelled) return;
          callbacks.onStageChange('idle');
          callbacks.onError(
            err instanceof Error ? err.message : 'Transcription failed. Try typing below.',
          );
          return;
        }
      }

      if (this.cancelled) return;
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
