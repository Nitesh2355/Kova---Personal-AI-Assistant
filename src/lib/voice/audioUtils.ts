/**
 * Shared browser audio helpers for voice capture providers:
 * - base64 encoding
 * - throttled microphone level meter (~15 fps to avoid 60 fps React re-render storms)
 * - safe MediaStream track cleanup
 */

export function blobToBase64(blob: Blob): Promise<string> {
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

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return 'audio/webm;codecs=opus';
  if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm';
  if (MediaRecorder.isTypeSupported('audio/mp4')) return 'audio/mp4';
  return '';
}

export function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore track stop failure
    }
  }
}

export interface AudioLevelMeterHandle {
  stop: () => void;
}

export function startAudioLevelMeter(
  stream: MediaStream,
  onAudioLevel: (level: number) => void,
  throttleMs = 65,
): AudioLevelMeterHandle {
  let rafId: number | null = null;
  let audioCtx: AudioContext | null = null;
  let stopped = false;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return { stop: () => onAudioLevel(0) };
    }
    const ctx = new AudioCtx();
    audioCtx = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    source.connect(analyser);

    const buffer = new Uint8Array(analyser.frequencyBinCount);
    let lastEmit = 0;

    const tick = (now: number) => {
      if (stopped) return;
      if (now - lastEmit >= throttleMs) {
        lastEmit = now;
        analyser.getByteFrequencyData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i];
        onAudioLevel(Math.min(1, (sum / buffer.length / 255) * 2.4));
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  } catch {
    // Visual audio meter is optional
  }

  return {
    stop() {
      stopped = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      onAudioLevel(0);
    },
  };
}
