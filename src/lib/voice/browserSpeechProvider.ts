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
  resultIndex?: number;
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
  maxAlternatives?: number;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

const DEFAULT_SILENCE_TIMEOUT_MS = 3000;
const DEFAULT_INITIAL_NO_SPEECH_MS = 15_000;
const DEFAULT_MAX_DURATION_MS = 120_000;
const RESTART_DELAY_MS = 120;
const MAX_CONSECUTIVE_EMPTY_RESTARTS = 20;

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

function isAndroidBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

/**
 * Joins accumulated finalized speech segments cleanly while avoiding duplicated overlap
 * phrases that Android Chrome occasionally re-emits across recognition restarts.
 */
export function mergeTranscriptSegments(segments: string[]): string {
  const cleaned: string[] = [];
  for (const raw of segments) {
    const seg = raw.replace(/\s+/g, ' ').trim();
    if (!seg) continue;
    const prev = cleaned[cleaned.length - 1];
    if (!prev) {
      cleaned.push(seg);
      continue;
    }
    const prevLower = prev.toLowerCase();
    const segLower = seg.toLowerCase();
    if (prevLower === segLower || prevLower.endsWith(segLower)) {
      continue;
    }
    if (segLower.startsWith(prevLower)) {
      cleaned[cleaned.length - 1] = seg;
      continue;
    }
    cleaned.push(seg);
  }
  return cleaned.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Continuous Browser SpeechRecognition provider with:
 * - continuous = true + interimResults = true
 * - automatic safe session restart when the browser fires onend unexpectedly mid-speech
 * - accumulated multi-sentence transcript segments (never loses earlier words on restart)
 * - configurable silence timeout (default 3.0s) so natural pauses never cut off speech
 * - single-submission guard preventing duplicate finalization or transcription calls
 * - Android Chrome audio-focus compatibility (avoids competing getUserMedia lock on Android)
 * - Optional MediaRecorder backup audio on desktop for multilingual AI fallback
 */
export class BrowserSpeechProvider implements VoiceSpeechProvider {
  readonly id = 'browser';
  readonly label = 'Continuous Live Speech';
  readonly supportsLiveInterim = true;

  private enableAiFallback: boolean;
  private recognition: SpeechRecognitionInstance | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private mediaStream: MediaStream | null = null;
  private meter: AudioLevelMeterHandle | null = null;
  private backupChunks: Blob[] = [];

  private callbacks: VoiceProviderCallbacks | null = null;
  private options: VoiceProviderStartOptions | null = null;

  private committedSegments: string[] = [];
  private activeSegmentFinal = '';
  private activeSegmentInterim = '';
  private hasHeardSpeech = false;
  private speechErrored = false;
  private consecutiveEmptyRestarts = 0;

  private manualStopRequested = false;
  private cancelled = false;
  private finalized = false;

  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private initialNoSpeechTimer: ReturnType<typeof setTimeout> | null = null;
  private maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private syntheticMeterTimer: ReturnType<typeof setInterval> | null = null;
  private lastSpeechActivityAt = 0;

  constructor(enableAiFallback = true) {
    this.enableAiFallback = enableAiFallback;
  }

  isSupported(): boolean {
    return hasBrowserSpeechSupport();
  }

  private clearAllTimers(): void {
    if (this.silenceTimer !== null) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.initialNoSpeechTimer !== null) {
      clearTimeout(this.initialNoSpeechTimer);
      this.initialNoSpeechTimer = null;
    }
    if (this.maxDurationTimer !== null) {
      clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.syntheticMeterTimer !== null) {
      clearInterval(this.syntheticMeterTimer);
      this.syntheticMeterTimer = null;
    }
  }

  private cleanupHardware(onAudioLevel?: (level: number) => void): void {
    this.clearAllTimers();
    if (this.meter) {
      this.meter.stop();
      this.meter = null;
    } else {
      onAudioLevel?.(0);
    }
    stopMediaStream(this.mediaStream);
    this.mediaStream = null;
  }

  private getCurrentCombinedTranscript(): string {
    return mergeTranscriptSegments([
      ...this.committedSegments,
      this.activeSegmentFinal,
      this.activeSegmentInterim,
    ]);
  }

  private commitActiveSegment(): void {
    const seg = (this.activeSegmentFinal || this.activeSegmentInterim).trim();
    if (seg) {
      this.committedSegments.push(seg);
      this.consecutiveEmptyRestarts = 0;
    }
    this.activeSegmentFinal = '';
    this.activeSegmentInterim = '';
  }

  private armSilenceTimer(): void {
    if (this.silenceTimer !== null) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    const threshold = this.options?.silenceTimeoutMs ?? DEFAULT_SILENCE_TIMEOUT_MS;
    if (threshold <= 0) return;

    this.silenceTimer = setTimeout(() => {
      if (this.cancelled || this.finalized || this.manualStopRequested) return;
      if (this.hasHeardSpeech) {
        this.manualStopRequested = true;
        this.stopRecognitionOrFinalize();
      }
    }, threshold);
  }

  private startSyntheticPulseMeter(onAudioLevel: (level: number) => void): void {
    if (this.syntheticMeterTimer !== null) return;
    this.syntheticMeterTimer = setInterval(() => {
      if (this.cancelled || this.finalized) return;
      const sinceSpeech = Date.now() - this.lastSpeechActivityAt;
      if (sinceSpeech < 900) {
        onAudioLevel(0.35 + Math.random() * 0.55);
      } else {
        onAudioLevel(0.08 + Math.random() * 0.1);
      }
    }, 110);
  }

  private stopRecognitionOrFinalize(): void {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const rec = this.recognition;
    if (rec) {
      try {
        rec.stop();
        return;
      } catch {
        // Fall through to direct finalize if stop() throws on already-ended instance
      }
    }
    void this.finalizeSession();
  }

  private stopBackupRecorder(): Promise<Blob | null> {
    return new Promise((resolve) => {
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
  }

  private async finalizeSession(): Promise<void> {
    if (this.finalized || this.cancelled) return;
    this.finalized = true;

    const callbacks = this.callbacks;
    const options = this.options;
    this.commitActiveSegment();
    const spoken = mergeTranscriptSegments(this.committedSegments);

    this.recognition = null;
    callbacks?.onStageChange('processing');

    const backupBlob = await this.stopBackupRecorder();
    this.backupChunks = [];
    this.cleanupHardware(callbacks?.onAudioLevel);

    if (this.cancelled || !callbacks || !options) return;

    if (spoken && !this.speechErrored) {
      callbacks.onFinalTranscript(spoken);
      return;
    }

    if (this.enableAiFallback && backupBlob && backupBlob.size > 1000) {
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
        callbacks.onStageChange('error');
        callbacks.onError(
          err instanceof Error ? err.message : 'Transcription failed. Please try again.',
        );
        return;
      }
    }

    if (this.cancelled) return;
    callbacks.onStageChange('error');
    callbacks.onError('No speech detected. Tap the microphone and speak clearly.');
  }

  private spawnRecognitionInstance(Ctor: SpeechRecognitionCtor): void {
    if (this.cancelled || this.finalized || this.manualStopRequested) return;
    const callbacks = this.callbacks;
    const options = this.options;
    if (!callbacks || !options) return;

    const recognition = new Ctor();
    this.recognition = recognition;
    recognition.continuous = true;
    recognition.interimResults = true;
    if ('maxAlternatives' in recognition) {
      recognition.maxAlternatives = 1;
    }
    recognition.lang = options.language === 'hi' ? 'hi-IN' : 'en-IN';

    this.activeSegmentFinal = '';
    this.activeSegmentInterim = '';

    recognition.onspeechstart = () => {
      this.hasHeardSpeech = true;
      this.lastSpeechActivityAt = Date.now();
      if (this.initialNoSpeechTimer !== null) {
        clearTimeout(this.initialNoSpeechTimer);
        this.initialNoSpeechTimer = null;
      }
      this.armSilenceTimer();
    };

    recognition.onresult = (ev) => {
      if (this.cancelled || this.finalized) return;

      let finals = '';
      let interim = '';
      for (let i = 0; i < ev.results.length; i++) {
        const res = ev.results[i];
        const piece = res?.[0]?.transcript ?? '';
        if (res.isFinal) {
          finals += (finals ? ' ' : '') + piece;
        } else {
          interim += (interim ? ' ' : '') + piece;
        }
      }

      this.activeSegmentFinal = finals.trim();
      this.activeSegmentInterim = interim.trim();

      const combined = this.getCurrentCombinedTranscript();
      if (combined) {
        this.hasHeardSpeech = true;
        this.lastSpeechActivityAt = Date.now();
        this.consecutiveEmptyRestarts = 0;
        if (this.initialNoSpeechTimer !== null) {
          clearTimeout(this.initialNoSpeechTimer);
          this.initialNoSpeechTimer = null;
        }
        callbacks.onInterimTranscript(combined);
        this.armSilenceTimer();
      }
    };

    recognition.onerror = (ev) => {
      if (this.cancelled || this.finalized) return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.cancelled = true;
        this.cleanupHardware(callbacks.onAudioLevel);
        callbacks.onStageChange('error');
        callbacks.onError('Microphone access was blocked by the browser.');
      } else if (ev.error === 'audio-capture') {
        this.cancelled = true;
        this.cleanupHardware(callbacks.onAudioLevel);
        callbacks.onStageChange('error');
        callbacks.onError('No working microphone was detected on this device.');
      } else if (ev.error === 'network') {
        // Let backup AI transcription recover on stop if available
        this.speechErrored = true;
        this.manualStopRequested = true;
      } else if (ev.error === 'no-speech') {
        // Ignore transient browser no-speech errors while our own silence timer manages pauses
      } else if (ev.error !== 'aborted') {
        this.speechErrored = true;
      }
    };

    recognition.onend = () => {
      this.recognition = null;
      if (this.cancelled || this.finalized) return;

      const hadSegmentText = Boolean(
        this.activeSegmentFinal.trim() || this.activeSegmentInterim.trim(),
      );
      this.commitActiveSegment();

      if (this.manualStopRequested || this.speechErrored) {
        void this.finalizeSession();
        return;
      }

      // Browser ended SpeechRecognition prematurely (very common on Android Chrome after brief pauses).
      // Keep listening continuously and preserve all previously captured words!
      if (!hadSegmentText) {
        this.consecutiveEmptyRestarts += 1;
      }
      if (this.consecutiveEmptyRestarts >= MAX_CONSECUTIVE_EMPTY_RESTARTS) {
        this.manualStopRequested = true;
        void this.finalizeSession();
        return;
      }

      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (this.cancelled || this.finalized || this.manualStopRequested) return;
        try {
          this.spawnRecognitionInstance(Ctor);
        } catch {
          this.manualStopRequested = true;
          void this.finalizeSession();
        }
      }, RESTART_DELAY_MS);
    };

    try {
      recognition.start();
    } catch {
      this.recognition = null;
      if (this.committedSegments.length > 0) {
        this.manualStopRequested = true;
        void this.finalizeSession();
      } else {
        this.cleanupHardware(callbacks.onAudioLevel);
        callbacks.onStageChange('error');
        callbacks.onError('Unable to start speech recognition. Please try again.');
      }
    }
  }

  async start(
    callbacks: VoiceProviderCallbacks,
    options: VoiceProviderStartOptions,
  ): Promise<void> {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      callbacks.onStageChange('error');
      callbacks.onError('Browser speech recognition is unavailable.');
      return;
    }

    this.callbacks = callbacks;
    this.options = options;
    this.committedSegments = [];
    this.activeSegmentFinal = '';
    this.activeSegmentInterim = '';
    this.backupChunks = [];
    this.hasHeardSpeech = false;
    this.speechErrored = false;
    this.consecutiveEmptyRestarts = 0;
    this.manualStopRequested = false;
    this.cancelled = false;
    this.finalized = false;
    this.lastSpeechActivityAt = 0;

    callbacks.onStageChange('requesting');

    // On Android Chrome, opening getUserMedia concurrently with SpeechRecognition can cause
    // Android audio focus conflicts that abruptly end recognition. On desktop browsers, they
    // coexist cleanly and give us both live waveform levels and a MediaRecorder fallback.
    const shouldOpenMediaStream =
      !isAndroidBrowser() &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';

    if (shouldOpenMediaStream) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (this.cancelled) {
          stopMediaStream(stream);
          return;
        }
        this.mediaStream = stream;
        this.meter = startAudioLevelMeter(stream, callbacks.onAudioLevel);
        if (this.enableAiFallback) {
          const mime = pickSupportedAudioMimeType();
          const rec = mime
            ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 48_000 })
            : new MediaRecorder(stream);
          this.mediaRecorder = rec;
          rec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) this.backupChunks.push(ev.data);
          };
          rec.start(500);
        }
      } catch (err: unknown) {
        const domErr = err as { name?: string };
        if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
          callbacks.onStageChange('error');
          callbacks.onError(
            'Microphone permission was denied. Allow microphone access in browser settings to speak.',
          );
          return;
        }
      }
    } else {
      this.startSyntheticPulseMeter(callbacks.onAudioLevel);
    }

    if (this.cancelled) {
      this.cleanupHardware(callbacks.onAudioLevel);
      return;
    }

    callbacks.onStageChange('recording');

    const initialNoSpeechMs = options.initialNoSpeechTimeoutMs ?? DEFAULT_INITIAL_NO_SPEECH_MS;
    if (initialNoSpeechMs > 0) {
      this.initialNoSpeechTimer = setTimeout(() => {
        if (!this.hasHeardSpeech && !this.cancelled && !this.finalized) {
          this.manualStopRequested = true;
          this.stopRecognitionOrFinalize();
        }
      }, initialNoSpeechMs);
    }

    const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
    if (maxDurationMs > 0) {
      this.maxDurationTimer = setTimeout(() => {
        if (!this.cancelled && !this.finalized) {
          this.manualStopRequested = true;
          this.stopRecognitionOrFinalize();
        }
      }, maxDurationMs);
    }

    this.spawnRecognitionInstance(Ctor);
  }

  stop(): void {
    if (this.cancelled || this.finalized) return;
    this.manualStopRequested = true;
    this.stopRecognitionOrFinalize();
  }

  cancel(): void {
    this.cancelled = true;
    this.manualStopRequested = true;
    this.finalized = true;
    this.clearAllTimers();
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
    this.committedSegments = [];
    this.activeSegmentFinal = '';
    this.activeSegmentInterim = '';
    this.cleanupHardware(this.callbacks?.onAudioLevel);
  }
}
