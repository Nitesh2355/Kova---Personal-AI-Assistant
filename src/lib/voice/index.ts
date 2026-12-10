import type { VoiceCaptureMode } from '../../shared/types.ts';
import { BrowserSpeechProvider, hasBrowserSpeechSupport } from './browserSpeechProvider.ts';
import { GeminiAudioSpeechProvider, hasGeminiAudioSupport } from './geminiAudioProvider.ts';
import type { VoiceSpeechProvider } from './types.ts';

export type {
  VoiceProviderCallbacks,
  VoiceProviderStartOptions,
  VoiceSpeechProvider,
  VoiceStage,
} from './types.ts';

export function hasSupportedVoiceProvider(_mode: VoiceCaptureMode): boolean {
  return hasBrowserSpeechSupport() || hasGeminiAudioSupport();
}

/**
 * Resolves the active Speech-to-Text provider based on user preference and browser capability.
 * Instantiates only the selected provider lazily on demand.
 */
export function resolveVoiceProvider(mode: VoiceCaptureMode): VoiceSpeechProvider | null {
  const browserSupported = hasBrowserSpeechSupport();
  const geminiSupported = hasGeminiAudioSupport();

  if (mode === 'gemini_audio') {
    if (geminiSupported) return new GeminiAudioSpeechProvider();
    if (browserSupported) return new BrowserSpeechProvider(false);
    return null;
  }

  if (mode === 'browser') {
    if (browserSupported) return new BrowserSpeechProvider(false);
    if (geminiSupported) return new GeminiAudioSpeechProvider();
    return null;
  }

  // 'auto' - Live browser transcription with seamless multilingual Gemini fallback
  if (browserSupported) return new BrowserSpeechProvider(true);
  if (geminiSupported) return new GeminiAudioSpeechProvider();
  return null;
}
