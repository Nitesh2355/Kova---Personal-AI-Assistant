import { CheckCircle2, Loader2, Mic, RotateCcw, Square, X } from 'lucide-react';
import type { VoiceStage } from '../lib/voice/types.ts';

interface VoiceRecorderBarProps {
  stage: VoiceStage;
  liveTranscript: string;
  audioLevel: number;
  elapsedSeconds: number;
  activeEngine: string | null;
  error: string | null;
  /** Optional external busy label (e.g. while AI interprets command) */
  externalBusyLabel?: string | null;
  onStop: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onDismissError: () => void;
}

const BAR_WEIGHTS = [0.42, 0.72, 1, 0.84, 0.58, 0.92, 0.65, 0.48];

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function VoiceRecorderBar({
  stage,
  liveTranscript,
  audioLevel,
  elapsedSeconds,
  activeEngine,
  error,
  externalBusyLabel,
  onStop,
  onCancel,
  onRetry,
  onDismissError,
}: VoiceRecorderBarProps) {
  const isBusy = stage === 'processing' || stage === 'transcribing' || Boolean(externalBusyLabel);
  const isRecording = stage === 'recording';
  const isRequesting = stage === 'requesting';
  const isCompleted = stage === 'completed' && !externalBusyLabel;
  const isError = stage === 'error' || Boolean(error);

  if (stage === 'idle' && !error && !externalBusyLabel) {
    return null;
  }

  if (isError && error) {
    return (
      <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-500 dark:text-rose-400">
            Microphone Error
          </p>
          <p className="text-xs text-rose-600 dark:text-rose-300 leading-relaxed break-words">
            {error}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onRetry}
            className="h-7 px-2.5 rounded-lg bg-surface hover:bg-elevated border border-edge-strong text-[11px] font-medium text-ink inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss microphone error"
            className="w-7 h-7 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  if (isCompleted) {
    return (
      <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 flex items-center gap-2.5">
        <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
            Voice captured
          </p>
          {liveTranscript && (
            <p className="text-xs text-ink-muted truncate">“{liveTranscript}”</p>
          )}
        </div>
      </div>
    );
  }

  if (isBusy) {
    const statusLabel =
      externalBusyLabel ||
      (stage === 'transcribing' ? 'Transcribing audio…' : 'Processing speech…');
    return (
      <div className="rounded-2xl bg-[#8215F5]/10 border border-[#8215F5]/30 px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 animate-spin text-accent-soft shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-ink">{statusLabel}</p>
            {liveTranscript && (
              <p className="text-xs text-ink-muted truncate">“{liveTranscript}”</p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="text-[11px] font-medium text-ink-muted hover:text-ink shrink-0 cursor-pointer"
        >
          Cancel
        </button>
      </div>
    );
  }

  // Requesting or Recording
  return (
    <div className="rounded-2xl bg-[#8215F5]/10 border border-[#8215F5]/35 px-3.5 py-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
          </span>
          <span className="text-xs font-semibold text-ink truncate">
            {isRequesting ? 'Requesting microphone…' : 'Recording'}
          </span>
          {isRecording && (
            <span className="text-xs font-medium text-accent-soft tabular-nums">
              {formatDuration(elapsedSeconds)}
            </span>
          )}
        </div>

        {/* Animated sound waveform */}
        <div className="flex items-center gap-[3px] h-5 shrink-0" aria-hidden="true">
          {BAR_WEIGHTS.map((weight, i) => {
            const dynamicH = isRecording
              ? Math.max(22, Math.min(100, (0.28 + audioLevel * 0.95) * weight * 100))
              : 28;
            return (
              <span
                key={i}
                className={`w-[3px] rounded-full bg-[#8215F5] dark:bg-[#B87AFF] transition-all duration-75 ${
                  isRecording && audioLevel < 0.06 ? 'animate-voice-bar' : ''
                }`}
                style={{
                  height: `${dynamicH}%`,
                  animationDelay: `${i * 0.09}s`,
                }}
              />
            );
          })}
        </div>
      </div>

      {/* Live transcription preview */}
      <div className="rounded-xl bg-canvas/70 border border-edge px-3 py-2 min-h-[38px] flex items-center gap-2">
        <Mic className="w-3.5 h-3.5 text-accent-soft shrink-0 self-start mt-0.5" />
        <p className="text-xs text-ink leading-relaxed break-words flex-1">
          {liveTranscript ? (
            liveTranscript
          ) : (
            <span className="text-ink-muted">
              {activeEngine === 'gemini_audio'
                ? 'Speak naturally in English, Hindi, or Hinglish. Tap Stop when done.'
                : 'Listening continuously (EN / HI / Hinglish)… pause briefly or tap Stop when finished.'}
            </span>
          )}
        </p>
      </div>

      {/* Controls: Stop + Cancel */}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-8 px-3 rounded-lg bg-surface hover:bg-elevated border border-edge text-xs font-medium text-ink-muted hover:text-ink transition-colors cursor-pointer"
        >
          Cancel
        </button>
        {isRecording && (
          <button
            type="button"
            onClick={onStop}
            className="h-8 px-3.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop &amp; Send</span>
          </button>
        )}
      </div>
    </div>
  );
}
