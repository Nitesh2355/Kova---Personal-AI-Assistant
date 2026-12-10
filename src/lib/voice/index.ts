import type { VoiceCaptureMode } from '../../shared/types.ts';
import { BrowserSpeechProvider } from './browserSpeechProvider.ts';
import { GeminiAudioSpeechProvider } from './geminiAudioProvider.ts';
import type { VoiceSpeechProvider } from './types.ts';

export type { VoiceProviderCallbacks, VoiceProviderStartOptions, VoiceSpeechProvider, VoiceStage } from './types.ts';

/**
 * Resolves the active Speech-to-Text provider based on user preference and browser capability.
 * New voice providers can be registered here without modifying UI components or NLU logic.
 */
export function resolveVoiceProvider(mode: VoiceCaptureMode): VoiceSpeechProvider | null {
  const browserAuto = new BrowserSpeechProvider(true);
  const browserOnly = new BrowserSpeechProvider(false);
  const geminiAudio = new GeminiAudioSpeechProvider();

  if (mode === 'gemini_audio') {
    if (geminiAudio.isSupported()) return geminiAudio;
    if (browserOnly.isSupported()) return browserOnly;
    return null;
  }

  if (mode === 'browser') {
    if (browserOnly.isSupported()) return browserOnly;
    if (geminiAudio.isSupported()) return geminiAudio;
    return null;
  }

  // 'auto' - Live browser transcription with seamless multilingual Gemini fallback
  if (browserAuto.isSupported()) return browserAuto;
  if (geminiAudio.isSupported()) return geminiAudio;
  return null;
}
