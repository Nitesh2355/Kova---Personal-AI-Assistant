import type { ActiveAiProviderId, AiModelInfo, VoiceAiProviderId } from '../src/shared/types.ts';

export const DEFAULT_GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
export const DEFAULT_OPENAI_TEXT_MODEL = 'gpt-4o-mini';
export const DEFAULT_OPENAI_TRANSCRIBE_MODEL = 'gpt-4o-mini-transcribe';
export const DEFAULT_CUSTOM_TEXT_MODEL = 'gpt-4o-mini';

export const ACTIVE_PROVIDERS: ReadonlySet<ActiveAiProviderId> = new Set([
  'gemini',
  'openai',
  'custom',
]);
export const VOICE_PROVIDERS: ReadonlySet<VoiceAiProviderId> = new Set(['gemini', 'openai']);

/**
 * Maintained catalog of supported Gemini and OpenAI models with explicit capability flags
 * and pricing ONLY where stable public list pricing is well-known (USD per 1M tokens).
 * When pricingPer1M is null, Kova never fabricates or guesses cost estimates.
 */
export const SUPPORTED_MODEL_CATALOG: Record<ActiveAiProviderId, AiModelInfo[]> = {
  gemini: [
    {
      id: 'gemini-4-hydrogen',
      provider: 'gemini',
      displayName: 'Gemini 4 Hydrogen (Default)',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'supported',
      pricingPer1M: null,
    },
    {
      id: 'gemini-2.5-flash',
      provider: 'gemini',
      displayName: 'Gemini 2.5 Flash',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: true,
      availability: 'supported',
      pricingPer1M: { input: 0.3, output: 2.5 },
    },
    {
      id: 'gemini-2.5-flash-lite',
      provider: 'gemini',
      displayName: 'Gemini 2.5 Flash-Lite',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: true,
      availability: 'supported',
      pricingPer1M: { input: 0.1, output: 0.4 },
    },
    {
      id: 'gemini-2.5-pro',
      provider: 'gemini',
      displayName: 'Gemini 2.5 Pro',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: true,
      availability: 'supported',
      pricingPer1M: { input: 1.25, output: 10.0 },
    },
    {
      id: 'gemini-3.5-transcribe',
      provider: 'gemini',
      displayName: 'Gemini 3.5 Transcribe (Voice)',
      supportsChat: false,
      supportsJson: false,
      supportsAudio: true,
      availability: 'supported',
      pricingPer1M: null,
    },
  ],
  openai: [
    {
      id: 'gpt-4o-mini',
      provider: 'openai',
      displayName: 'GPT-4o mini',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'supported',
      pricingPer1M: { input: 0.15, output: 0.6 },
    },
    {
      id: 'gpt-4o',
      provider: 'openai',
      displayName: 'GPT-4o',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'supported',
      pricingPer1M: { input: 2.5, output: 10.0 },
    },
    {
      id: 'gpt-4.1-mini',
      provider: 'openai',
      displayName: 'GPT-4.1 mini',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'supported',
      pricingPer1M: { input: 0.4, output: 1.6 },
    },
    {
      id: 'gpt-4.1-nano',
      provider: 'openai',
      displayName: 'GPT-4.1 nano',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'supported',
      pricingPer1M: { input: 0.1, output: 0.4 },
    },
    {
      id: 'gpt-4.1',
      provider: 'openai',
      displayName: 'GPT-4.1',
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'supported',
      pricingPer1M: { input: 2.0, output: 8.0 },
    },
    {
      id: 'gpt-4o-mini-transcribe',
      provider: 'openai',
      displayName: 'GPT-4o mini Transcribe (Voice)',
      supportsChat: false,
      supportsJson: false,
      supportsAudio: true,
      availability: 'supported',
      pricingPer1M: null,
    },
    {
      id: 'whisper-1',
      provider: 'openai',
      displayName: 'Whisper 1 (Voice)',
      supportsChat: false,
      supportsJson: false,
      supportsAudio: true,
      availability: 'supported',
      pricingPer1M: null,
    },
  ],
  custom: [],
};

export function getCatalogModels(provider: ActiveAiProviderId): AiModelInfo[] {
  return (SUPPORTED_MODEL_CATALOG[provider] ?? []).map((m) => ({ ...m }));
}

export function findCatalogModel(
  provider: ActiveAiProviderId,
  modelId: string,
): AiModelInfo | undefined {
  const normalized = modelId.trim();
  return SUPPORTED_MODEL_CATALOG[provider].find((m) => m.id === normalized);
}

/**
 * Infers safe capability flags for a model returned dynamically from a provider API.
 */
export function inferModelInfo(
  provider: ActiveAiProviderId,
  rawId: string,
  displayName?: string,
): AiModelInfo | null {
  const id = rawId.replace(/^models\//, '').trim();
  if (!id) return null;

  const catalogMatch = findCatalogModel(provider, id);
  if (catalogMatch) {
    return { ...catalogMatch, availability: 'verified' };
  }

  const lower = id.toLowerCase();

  if (provider === 'gemini') {
    if (!lower.startsWith('gemini-')) return null;
    if (
      lower.includes('embedding') ||
      lower.includes('imagen') ||
      lower.includes('veo') ||
      lower.includes('aqa') ||
      lower.includes('tts') ||
      lower.startsWith('gemini-1.') ||
      lower.startsWith('gemini-2.0')
    ) {
      return null;
    }
    const isTranscribeOnly = lower.includes('transcribe');
    const supportsAudio = isTranscribeOnly || lower.includes('2.5') || lower.includes('3.');
    return {
      id,
      provider: 'gemini',
      displayName: displayName?.trim() || id,
      supportsChat: !isTranscribeOnly,
      supportsJson: !isTranscribeOnly,
      supportsAudio,
      availability: 'verified',
      pricingPer1M: null,
    };
  }

  if (provider === 'openai') {
    const isAudioModel =
      lower === 'whisper-1' || lower.includes('transcribe');
    const isExcluded =
      lower.includes('embedding') ||
      lower.includes('moderation') ||
      lower.includes('dall-e') ||
      lower.includes('tts') ||
      lower.includes('realtime') ||
      lower.includes('audio-preview') ||
      lower.includes('search-preview') ||
      lower.includes('instruct') ||
      lower.startsWith('babbage') ||
      lower.startsWith('davinci') ||
      lower.startsWith('ft:');

    if (isExcluded) return null;

    if (isAudioModel) {
      return {
        id,
        provider: 'openai',
        displayName: id,
        supportsChat: false,
        supportsJson: false,
        supportsAudio: true,
        availability: 'verified',
        pricingPer1M: null,
      };
    }

    const isChatModel =
      lower.startsWith('gpt-4') ||
      lower.startsWith('gpt-5') ||
      lower.startsWith('o3') ||
      lower.startsWith('o4');

    if (!isChatModel) return null;

    return {
      id,
      provider: 'openai',
      displayName: id,
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'verified',
      pricingPer1M: null,
    };
  }

  if (provider === 'custom') {
    const isExcluded =
      lower.includes('embedding') ||
      lower.includes('embed-') ||
      lower.includes('moderation') ||
      lower.includes('dall-e') ||
      lower.includes('tts') ||
      lower.includes('whisper') ||
      lower.includes('transcribe') ||
      lower.includes('rerank');

    if (isExcluded) return null;

    return {
      id,
      provider: 'custom',
      displayName: displayName?.trim() || id,
      supportsChat: true,
      supportsJson: true,
      supportsAudio: false,
      availability: 'verified',
      pricingPer1M: null,
    };
  }

  return null;
}

export function validateModelCapability(
  provider: ActiveAiProviderId,
  modelId: string,
  required: 'chat' | 'json' | 'audio',
): { valid: boolean; reason?: string } {
  const cleanId = modelId.trim();
  const idPattern =
    provider === 'custom' ? /^[A-Za-z0-9._:/@-]{1,120}$/ : /^[A-Za-z0-9._:-]{1,100}$/;

  if (!cleanId || !idPattern.test(cleanId)) {
    return { valid: false, reason: 'Invalid model identifier.' };
  }

  if (provider === 'custom') {
    if (required === 'audio') {
      return {
        valid: false,
        reason: 'Voice transcription requires a Gemini or OpenAI audio model.',
      };
    }
    return { valid: true };
  }

  const info = findCatalogModel(provider, cleanId) ?? inferModelInfo(provider, cleanId);
  if (!info) {
    return {
      valid: false,
      reason: `Model "${cleanId}" is not recognized as a supported ${provider === 'gemini' ? 'Gemini' : 'OpenAI'} model.`,
    };
  }

  if (required === 'chat' && !info.supportsChat) {
    return {
      valid: false,
      reason: `Model "${cleanId}" is an audio-only model and does not support chat/text generation.`,
    };
  }

  if (required === 'json' && !info.supportsJson) {
    return {
      valid: false,
      reason: `Model "${cleanId}" does not support structured JSON responses.`,
    };
  }

  if (required === 'audio' && !info.supportsAudio) {
    return {
      valid: false,
      reason: `Model "${cleanId}" does not support audio transcription. Choose a voice-capable model.`,
    };
  }

  return { valid: true };
}

/**
 * Computes estimated USD cost ONLY when both token counts were genuinely reported by the provider
 * and reliable model list pricing is known. Returns null otherwise (never invents cost).
 */
export function estimateRequestCostUsd(
  provider: ActiveAiProviderId,
  modelId: string,
  inputTokens: number | null,
  outputTokens: number | null,
): number | null {
  if (
    typeof inputTokens !== 'number' ||
    typeof outputTokens !== 'number' ||
    !Number.isFinite(inputTokens) ||
    !Number.isFinite(outputTokens) ||
    inputTokens < 0 ||
    outputTokens < 0
  ) {
    return null;
  }

  const info = findCatalogModel(provider, modelId);
  if (!info?.pricingPer1M) return null;

  const inputCost = (inputTokens / 1_000_000) * info.pricingPer1M.input;
  const outputCost = (outputTokens / 1_000_000) * info.pricingPer1M.output;
  return Number((inputCost + outputCost).toFixed(6));
}

export function getDefaultTextModelForProvider(provider: ActiveAiProviderId): string {
  if (provider === 'openai') return DEFAULT_OPENAI_TEXT_MODEL;
  if (provider === 'custom') return DEFAULT_CUSTOM_TEXT_MODEL;
  return DEFAULT_GEMINI_TEXT_MODEL;
}

export function getDefaultAudioModelForProvider(provider: VoiceAiProviderId): string {
  return provider === 'openai' ? DEFAULT_OPENAI_TRANSCRIBE_MODEL : DEFAULT_GEMINI_TRANSCRIBE_MODEL;
}
