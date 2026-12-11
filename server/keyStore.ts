import { randomUUID } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ActiveAiProviderId,
  AiFallbackEntry,
  AiKeyStatus,
  AiProviderManagerState,
  AiProviderSettings,
  AiUsageRecord,
  MaskedAiProviderKey,
} from '../src/shared/types.ts';
import {
  executeWithFallback,
  getLegacyGeminiApiKey,
  type AiExecutionResult,
  type AiExecutionRunner,
  type AiGenerateTextRequest,
  type AiRouteCandidate,
  type AiTranscribeAudioRequest,
  type FallbackAttemptOutcome,
} from './aiProvider.ts';
import {
  decryptApiKey,
  encryptApiKey,
  isEncryptionConfigured,
  maskApiKey,
  sanitizeSecretText,
} from './crypto.ts';
import {
  ACTIVE_PROVIDERS,
  DEFAULT_GEMINI_TEXT_MODEL,
  DEFAULT_GEMINI_TRANSCRIBE_MODEL,
  estimateRequestCostUsd,
  getDefaultAudioModelForProvider,
  getDefaultTextModelForProvider,
  validateModelCapability,
} from './modelCatalog.ts';

interface KeyRow {
  id: string;
  user_id: string;
  provider: string;
  label: string;
  masked_key: string;
  encrypted_key?: string;
  iv?: string;
  auth_tag?: string;
  enabled: boolean;
  status: AiKeyStatus;
  last_tested_at: string | null;
  last_used_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

interface SettingsRow {
  user_id: string;
  primary_provider: string;
  primary_key_id: string | null;
  primary_model: string;
  fallback_chain: unknown;
  voice_provider: string;
  voice_key_id: string | null;
  voice_model: string;
  allow_legacy_fallback: boolean;
  updated_at: string;
}

interface UsageRow {
  id: string;
  user_id: string;
  provider: string;
  model: string;
  request_count: number;
  success_count: number;
  error_count: number;
  input_tokens: number | string;
  output_tokens: number | string;
  token_reported_requests: number;
  estimated_cost_usd: number | string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  updated_at: string;
}

const MAX_KEYS_PER_USER = 20;
const MAX_FALLBACK_ENTRIES = 6;
const SAFE_KEY_COLUMNS =
  'id, user_id, provider, label, masked_key, enabled, status, last_tested_at, last_used_at, last_error, created_at, updated_at';

export function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(error.message?.includes('Could not find the table')) ||
    Boolean(error.message?.includes('does not exist'))
  );
}

function asActiveProvider(raw: unknown): ActiveAiProviderId {
  return raw === 'openai' ? 'openai' : 'gemini';
}

function makeAad(userId: string, provider: ActiveAiProviderId): string {
  return `${userId}:${provider}`;
}

function mapMaskedKey(row: KeyRow): MaskedAiProviderKey {
  return {
    id: row.id,
    provider: asActiveProvider(row.provider),
    label: row.label,
    maskedKey: row.masked_key,
    enabled: Boolean(row.enabled),
    status: row.enabled ? row.status || 'connected' : 'disabled',
    lastTestedAt: row.last_tested_at ?? null,
    lastUsedAt: row.last_used_at ?? null,
    lastError: row.last_error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sanitizeFallbackChain(raw: unknown): AiFallbackEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: AiFallbackEntry[] = [];
  for (const item of raw.slice(0, MAX_FALLBACK_ENTRIES)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.provider !== 'string' || !ACTIVE_PROVIDERS.has(obj.provider as ActiveAiProviderId)) {
      continue;
    }
    const provider = obj.provider as ActiveAiProviderId;
    const model =
      typeof obj.model === 'string' && obj.model.trim()
        ? obj.model.trim().slice(0, 100)
        : getDefaultTextModelForProvider(provider);
    const cap = validateModelCapability(provider, model, 'chat');
    if (!cap.valid) continue;

    out.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : randomUUID(),
      provider,
      keyId: typeof obj.keyId === 'string' && obj.keyId.trim() ? obj.keyId.trim().slice(0, 64) : null,
      model,
      enabled: obj.enabled !== false,
    });
  }
  return out;
}

export function getDefaultProviderSettings(): AiProviderSettings {
  return {
    primaryProvider: 'gemini',
    primaryKeyId: null,
    primaryModel: DEFAULT_GEMINI_TEXT_MODEL,
    fallbackChain: [],
    voiceProvider: 'gemini',
    voiceKeyId: null,
    voiceModel: DEFAULT_GEMINI_TRANSCRIBE_MODEL,
    allowLegacyFallback: true,
    updatedAt: null,
  };
}

function mapSettings(row: SettingsRow | null): AiProviderSettings {
  if (!row) return getDefaultProviderSettings();
  const primaryProvider = asActiveProvider(row.primary_provider);
  const voiceProvider = asActiveProvider(row.voice_provider);
  return {
    primaryProvider,
    primaryKeyId: row.primary_key_id ?? null,
    primaryModel: row.primary_model || getDefaultTextModelForProvider(primaryProvider),
    fallbackChain: sanitizeFallbackChain(row.fallback_chain),
    voiceProvider,
    voiceKeyId: row.voice_key_id ?? null,
    voiceModel: row.voice_model || getDefaultAudioModelForProvider(voiceProvider),
    allowLegacyFallback: row.allow_legacy_fallback !== false,
    updatedAt: row.updated_at ?? null,
  };
}

function mapUsage(row: UsageRow): AiUsageRecord {
  const tokenReported = Math.max(0, Number(row.token_reported_requests) || 0);
  const inputTokens = tokenReported > 0 ? Math.max(0, Number(row.input_tokens) || 0) : null;
  const outputTokens = tokenReported > 0 ? Math.max(0, Number(row.output_tokens) || 0) : null;
  const rawCost =
    row.estimated_cost_usd === null || row.estimated_cost_usd === undefined
      ? null
      : Number(row.estimated_cost_usd);

  return {
    id: row.id,
    provider: asActiveProvider(row.provider),
    model: row.model,
    requestCount: Math.max(0, Number(row.request_count) || 0),
    successCount: Math.max(0, Number(row.success_count) || 0),
    errorCount: Math.max(0, Number(row.error_count) || 0),
    inputTokens,
    outputTokens,
    tokenReportedRequests: tokenReported,
    estimatedCostUsd: rawCost !== null && Number.isFinite(rawCost) ? Number(rawCost.toFixed(6)) : null,
    lastSuccessAt: row.last_success_at ?? null,
    lastError: row.last_error ?? null,
    lastErrorAt: row.last_error_at ?? null,
    updatedAt: row.updated_at,
  };
}

export async function getManagerState(
  sb: SupabaseClient,
  userId: string,
): Promise<AiProviderManagerState> {
  const [keysRes, settingsRes, usageRes] = await Promise.all([
    sb
      .from('ai_provider_keys')
      .select(SAFE_KEY_COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    sb.from('ai_provider_settings').select('*').eq('user_id', userId).maybeSingle(),
    sb
      .from('ai_usage_stats')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(40),
  ]);

  if (
    isMissingTableError(keysRes.error) ||
    isMissingTableError(settingsRes.error) ||
    isMissingTableError(usageRes.error)
  ) {
    return {
      keys: [],
      settings: getDefaultProviderSettings(),
      usage: [],
      encryptionConfigured: isEncryptionConfigured(),
      legacyGeminiConfigured: Boolean(getLegacyGeminiApiKey()),
      tablesReady: false,
    };
  }

  if (keysRes.error) throw new Error(keysRes.error.message || 'Could not load AI provider keys.');
  if (settingsRes.error) {
    throw new Error(settingsRes.error.message || 'Could not load AI provider settings.');
  }
  if (usageRes.error) throw new Error(usageRes.error.message || 'Could not load AI usage stats.');

  return {
    keys: ((keysRes.data as KeyRow[]) || []).map(mapMaskedKey),
    settings: mapSettings((settingsRes.data as SettingsRow | null) ?? null),
    usage: ((usageRes.data as UsageRow[]) || []).map(mapUsage),
    encryptionConfigured: isEncryptionConfigured(),
    legacyGeminiConfigured: Boolean(getLegacyGeminiApiKey()),
    tablesReady: true,
  };
}

export async function createEncryptedKey(
  sb: SupabaseClient,
  userId: string,
  params: {
    provider: ActiveAiProviderId;
    label: string;
    apiKey: string;
    status?: AiKeyStatus;
    lastTestedAt?: string | null;
    lastError?: string | null;
  },
): Promise<MaskedAiProviderKey> {
  const { count, error: countErr } = await sb
    .from('ai_provider_keys')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (countErr) {
    if (isMissingTableError(countErr)) {
      throw new Error(
        'AI provider tables are not initialized in Supabase yet. Run the updated supabase/schema.sql in Supabase SQL Editor.',
      );
    }
    throw new Error(countErr.message || 'Could not check existing API keys.');
  }

  if ((count ?? 0) >= MAX_KEYS_PER_USER) {
    throw new Error(`You can store up to ${MAX_KEYS_PER_USER} API keys per account.`);
  }

  const encrypted = encryptApiKey(params.apiKey, makeAad(userId, params.provider));
  const maskedKey = maskApiKey(params.apiKey);

  const { data, error } = await sb
    .from('ai_provider_keys')
    .insert({
      user_id: userId,
      provider: params.provider,
      label: params.label.trim().slice(0, 64),
      masked_key: maskedKey,
      encrypted_key: encrypted.encryptedKey,
      iv: encrypted.iv,
      auth_tag: encrypted.authTag,
      enabled: true,
      status: params.status ?? 'connected',
      last_tested_at: params.lastTestedAt ?? null,
      last_error: params.lastError ? sanitizeSecretText(params.lastError) : null,
    })
    .select(SAFE_KEY_COLUMNS)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Could not save encrypted API key.');
  }

  return mapMaskedKey(data as KeyRow);
}

export async function updateEncryptedKey(
  sb: SupabaseClient,
  userId: string,
  keyId: string,
  patch: {
    label?: string;
    apiKey?: string;
    enabled?: boolean;
    status?: AiKeyStatus;
    lastTestedAt?: string | null;
    lastError?: string | null;
  },
): Promise<MaskedAiProviderKey> {
  const { data: existing, error: fetchErr } = await sb
    .from('ai_provider_keys')
    .select(SAFE_KEY_COLUMNS)
    .eq('id', keyId)
    .eq('user_id', userId)
    .maybeSingle();

  if (fetchErr) throw new Error(fetchErr.message || 'Could not load API key.');
  if (!existing) throw new Error('API key not found.');

  const provider = asActiveProvider((existing as KeyRow).provider);
  const dbPatch: Record<string, unknown> = {};

  if (patch.label !== undefined) {
    const clean = patch.label.trim().slice(0, 64);
    if (!clean) throw new Error('Key label cannot be empty.');
    dbPatch.label = clean;
  }

  if (patch.apiKey !== undefined) {
    const encrypted = encryptApiKey(patch.apiKey, makeAad(userId, provider));
    dbPatch.masked_key = maskApiKey(patch.apiKey);
    dbPatch.encrypted_key = encrypted.encryptedKey;
    dbPatch.iv = encrypted.iv;
    dbPatch.auth_tag = encrypted.authTag;
  }

  if (patch.enabled !== undefined) {
    dbPatch.enabled = Boolean(patch.enabled);
    if (!patch.enabled) {
      dbPatch.status = 'disabled';
    } else if (patch.status === undefined && (existing as KeyRow).status === 'disabled') {
      dbPatch.status = 'connected';
    }
  }

  if (patch.status !== undefined) {
    dbPatch.status = patch.status;
  }

  if (patch.lastTestedAt !== undefined) {
    dbPatch.last_tested_at = patch.lastTestedAt;
  }

  if (patch.lastError !== undefined) {
    dbPatch.last_error = patch.lastError ? sanitizeSecretText(patch.lastError) : null;
  }

  const { data, error } = await sb
    .from('ai_provider_keys')
    .update(dbPatch)
    .eq('id', keyId)
    .eq('user_id', userId)
    .select(SAFE_KEY_COLUMNS)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Could not update API key.');
  }

  return mapMaskedKey(data as KeyRow);
}

export async function deleteEncryptedKey(
  sb: SupabaseClient,
  userId: string,
  keyId: string,
): Promise<void> {
  const { error } = await sb
    .from('ai_provider_keys')
    .delete()
    .eq('id', keyId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(error.message || 'Could not delete API key.');
  }

  // Prune any references to the deleted key from fallback_chain
  const { data: settingsRow } = await sb
    .from('ai_provider_settings')
    .select('fallback_chain')
    .eq('user_id', userId)
    .maybeSingle();

  if (settingsRow) {
    const chain = sanitizeFallbackChain((settingsRow as { fallback_chain?: unknown }).fallback_chain);
    const cleaned = chain.map((entry) =>
      entry.keyId === keyId ? { ...entry, keyId: null } : entry,
    );
    await sb
      .from('ai_provider_settings')
      .update({ fallback_chain: cleaned })
      .eq('user_id', userId);
  }
}

/**
 * Decrypts a single saved key owned by `userId` strictly on the server for immediate use
 * (e.g. re-testing a saved key or listing available models for that key).
 */
export async function decryptOwnedKeyForServerUse(
  sb: SupabaseClient,
  userId: string,
  keyId: string,
): Promise<{ provider: ActiveAiProviderId; apiKey: string; label: string }> {
  const { data, error } = await sb
    .from('ai_provider_keys')
    .select('id, provider, label, encrypted_key, iv, auth_tag')
    .eq('id', keyId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message || 'Could not retrieve stored key.');
  if (!data) throw new Error('API key not found.');

  const row = data as KeyRow;
  const provider = asActiveProvider(row.provider);
  const apiKey = decryptApiKey(
    {
      encryptedKey: row.encrypted_key || '',
      iv: row.iv || '',
      authTag: row.auth_tag || '',
    },
    makeAad(userId, provider),
  );
  return { provider, apiKey, label: row.label };
}

export async function saveUserProviderSettings(
  sb: SupabaseClient,
  userId: string,
  input: {
    primaryProvider: ActiveAiProviderId;
    primaryKeyId: string | null;
    primaryModel: string;
    fallbackChain: AiFallbackEntry[];
    voiceProvider: ActiveAiProviderId;
    voiceKeyId: string | null;
    voiceModel: string;
    allowLegacyFallback: boolean;
  },
): Promise<AiProviderSettings> {
  const primaryCap = validateModelCapability(input.primaryProvider, input.primaryModel, 'chat');
  if (!primaryCap.valid) {
    throw new Error(primaryCap.reason || 'Invalid primary model selection.');
  }

  const voiceCap = validateModelCapability(input.voiceProvider, input.voiceModel, 'audio');
  if (!voiceCap.valid) {
    throw new Error(voiceCap.reason || 'Invalid voice transcription model selection.');
  }

  // Verify any referenced keyIds actually belong to this user and match their provider
  const { data: ownedKeyRows, error: keysErr } = await sb
    .from('ai_provider_keys')
    .select('id, provider')
    .eq('user_id', userId);

  if (keysErr) {
    if (isMissingTableError(keysErr)) {
      throw new Error(
        'AI provider tables are not initialized in Supabase yet. Run the updated supabase/schema.sql in Supabase SQL Editor.',
      );
    }
    throw new Error(keysErr.message || 'Could not validate selected keys.');
  }

  const keyProviderById = new Map<string, ActiveAiProviderId>(
    ((ownedKeyRows as Array<{ id: string; provider: string }>) || []).map((k) => [
      k.id,
      asActiveProvider(k.provider),
    ]),
  );

  const validateKeyOwnership = (
    keyId: string | null,
    expectedProvider: ActiveAiProviderId,
  ): string | null => {
    if (!keyId) return null;
    const foundProvider = keyProviderById.get(keyId);
    if (!foundProvider || foundProvider !== expectedProvider) return null;
    return keyId;
  };

  const sanitizedChain = sanitizeFallbackChain(input.fallbackChain).map((entry) => ({
    ...entry,
    keyId: validateKeyOwnership(entry.keyId, entry.provider),
  }));

  const payload = {
    user_id: userId,
    primary_provider: input.primaryProvider,
    primary_key_id: validateKeyOwnership(input.primaryKeyId, input.primaryProvider),
    primary_model: input.primaryModel.trim().slice(0, 100),
    fallback_chain: sanitizedChain,
    voice_provider: input.voiceProvider,
    voice_key_id: validateKeyOwnership(input.voiceKeyId, input.voiceProvider),
    voice_model: input.voiceModel.trim().slice(0, 100),
    allow_legacy_fallback: Boolean(input.allowLegacyFallback),
  };

  const { data, error } = await sb
    .from('ai_provider_settings')
    .upsert(payload, { onConflict: 'user_id' })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Could not save AI provider settings.');
  }

  return mapSettings(data as SettingsRow);
}

async function resolveExecutionCandidates(
  sb: SupabaseClient,
  userId: string,
  mode: 'text' | 'audio',
): Promise<AiRouteCandidate[]> {
  const candidates: AiRouteCandidate[] = [];
  const dedup = new Set<string>();

  const pushUnique = (cand: AiRouteCandidate) => {
    const sig = `${cand.provider}|${cand.keyId ?? 'legacy'}|${cand.model}`;
    if (dedup.has(sig)) return;
    dedup.add(sig);
    candidates.push(cand);
  };

  let settings = getDefaultProviderSettings();
  let keyRows: KeyRow[] = [];

  try {
    const [settingsRes, keysRes] = await Promise.all([
      sb.from('ai_provider_settings').select('*').eq('user_id', userId).maybeSingle(),
      sb
        .from('ai_provider_keys')
        .select('id, user_id, provider, label, masked_key, encrypted_key, iv, auth_tag, enabled, status')
        .eq('user_id', userId)
        .eq('enabled', true)
        .order('created_at', { ascending: true }),
    ]);

    if (!isMissingTableError(settingsRes.error) && settingsRes.data) {
      settings = mapSettings(settingsRes.data as SettingsRow);
    }
    if (!isMissingTableError(keysRes.error) && Array.isArray(keysRes.data)) {
      keyRows = keysRes.data as KeyRow[];
    }
  } catch {
    // Fall back safely to legacy server Gemini during migration
  }

  const pickKeyRow = (provider: ActiveAiProviderId, preferredKeyId: string | null): KeyRow | null => {
    if (preferredKeyId) {
      const exact = keyRows.find((k) => k.id === preferredKeyId && asActiveProvider(k.provider) === provider);
      if (exact) return exact;
    }
    return keyRows.find((k) => asActiveProvider(k.provider) === provider) ?? null;
  };

  const tryDecryptCandidate = (
    row: KeyRow | null,
    provider: ActiveAiProviderId,
    model: string,
  ): AiRouteCandidate | null => {
    if (!row || !row.encrypted_key || !row.iv || !row.auth_tag) return null;
    if (!isEncryptionConfigured()) return null;
    try {
      const apiKey = decryptApiKey(
        {
          encryptedKey: row.encrypted_key,
          iv: row.iv,
          authTag: row.auth_tag,
        },
        makeAad(userId, provider),
      );
      return {
        provider,
        model,
        apiKey,
        keyId: row.id,
        label: row.label,
      };
    } catch {
      return null;
    }
  };

  if (mode === 'text') {
    // 1. Primary configured provider + model
    const primaryKeyRow = pickKeyRow(settings.primaryProvider, settings.primaryKeyId);
    const primaryCand = tryDecryptCandidate(
      primaryKeyRow,
      settings.primaryProvider,
      settings.primaryModel,
    );
    if (primaryCand) {
      pushUnique(primaryCand);
    }

    // 2. User-configured backup fallback chain in exact priority order
    for (const entry of settings.fallbackChain) {
      if (!entry.enabled) continue;
      const keyRow = pickKeyRow(entry.provider, entry.keyId);
      const cand = tryDecryptCandidate(keyRow, entry.provider, entry.model);
      if (cand) {
        pushUnique(cand);
      }
    }

    // 3. Temporary legacy server GEMINI_API_KEY fallback during migration
    const legacyKey = getLegacyGeminiApiKey();
    if (legacyKey && (settings.allowLegacyFallback || candidates.length === 0)) {
      pushUnique({
        provider: 'gemini',
        model: DEFAULT_GEMINI_TEXT_MODEL,
        apiKey: legacyKey,
        keyId: null,
        label: 'Server Gemini (Legacy)',
        isLegacyEnv: true,
      });
    }
  } else {
    // Audio transcription route: ONLY audio-capable providers/models
    const voiceKeyRow = pickKeyRow(settings.voiceProvider, settings.voiceKeyId);
    const voiceModel = validateModelCapability(settings.voiceProvider, settings.voiceModel, 'audio')
      .valid
      ? settings.voiceModel
      : getDefaultAudioModelForProvider(settings.voiceProvider);
    const primaryVoice = tryDecryptCandidate(voiceKeyRow, settings.voiceProvider, voiceModel);
    if (primaryVoice) {
      pushUnique(primaryVoice);
    }

    // Secondary user key on the alternate audio-capable provider
    const altProvider: ActiveAiProviderId = settings.voiceProvider === 'gemini' ? 'openai' : 'gemini';
    const altKeyRow = pickKeyRow(altProvider, null);
    const altVoice = tryDecryptCandidate(
      altKeyRow,
      altProvider,
      getDefaultAudioModelForProvider(altProvider),
    );
    if (altVoice) {
      pushUnique(altVoice);
    }

    // Temporary legacy server Gemini transcription fallback
    const legacyKey = getLegacyGeminiApiKey();
    if (legacyKey && (settings.allowLegacyFallback || candidates.length === 0)) {
      pushUnique({
        provider: 'gemini',
        model: DEFAULT_GEMINI_TRANSCRIBE_MODEL,
        apiKey: legacyKey,
        keyId: null,
        label: 'Server Gemini Voice (Legacy)',
        isLegacyEnv: true,
      });
    }
  }

  return candidates;
}

async function recordUsageAndKeyHealth(
  sb: SupabaseClient,
  userId: string,
  outcome: FallbackAttemptOutcome,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const { candidate, success, usage, error } = outcome;

  // 1. Update key status/health if a user-managed key was used
  if (candidate.keyId) {
    const keyPatch: Record<string, unknown> = success
      ? {
          status: 'connected',
          last_used_at: nowIso,
          last_error: null,
        }
      : {
          ...(error?.keyStatusImpact ? { status: error.keyStatusImpact } : {}),
          last_error: sanitizeSecretText(error?.userMessage || 'Provider request failed'),
        };

    await sb
      .from('ai_provider_keys')
      .update(keyPatch)
      .eq('id', candidate.keyId)
      .eq('user_id', userId);
  }

  // 2. Upsert compact per-user + provider + model usage aggregate
  const { data: existingRow, error: fetchErr } = await sb
    .from('ai_usage_stats')
    .select('*')
    .eq('user_id', userId)
    .eq('provider', candidate.provider)
    .eq('model', candidate.model)
    .maybeSingle();

  if (fetchErr && isMissingTableError(fetchErr)) {
    return;
  }

  const prev = existingRow as UsageRow | null;
  const hasRealTokens =
    success &&
    typeof usage?.inputTokens === 'number' &&
    typeof usage?.outputTokens === 'number';

  const addedCost = hasRealTokens
    ? estimateRequestCostUsd(
        candidate.provider,
        candidate.model,
        usage!.inputTokens,
        usage!.outputTokens,
      )
    : null;

  const prevCost =
    prev?.estimated_cost_usd === null || prev?.estimated_cost_usd === undefined
      ? null
      : Number(prev.estimated_cost_usd);

  const nextCost =
    addedCost !== null
      ? Number(((prevCost ?? 0) + addedCost).toFixed(6))
      : prevCost;

  const upsertPayload = {
    user_id: userId,
    provider: candidate.provider,
    model: candidate.model,
    request_count: (Number(prev?.request_count) || 0) + 1,
    success_count: (Number(prev?.success_count) || 0) + (success ? 1 : 0),
    error_count: (Number(prev?.error_count) || 0) + (success ? 0 : 1),
    input_tokens: (Number(prev?.input_tokens) || 0) + (hasRealTokens ? usage!.inputTokens! : 0),
    output_tokens: (Number(prev?.output_tokens) || 0) + (hasRealTokens ? usage!.outputTokens! : 0),
    token_reported_requests:
      (Number(prev?.token_reported_requests) || 0) + (hasRealTokens ? 1 : 0),
    estimated_cost_usd: nextCost,
    last_success_at: success ? nowIso : (prev?.last_success_at ?? null),
    last_error: success
      ? (prev?.last_error ?? null)
      : sanitizeSecretText(error?.userMessage || 'Provider request failed'),
    last_error_at: success ? (prev?.last_error_at ?? null) : nowIso,
  };

  await sb.from('ai_usage_stats').upsert(upsertPayload, {
    onConflict: 'user_id,provider,model',
  });
}

/**
 * Creates a request-scoped AI runner for a verified user that:
 * 1. Resolves their configured primary provider/model + fallback chain (decrypting keys only in memory),
 * 2. Executes with automatic fallback on quota/rate-limit/timeout/outage errors,
 * 3. Records real usage/token/cost metrics and key health cleanly.
 */
export function createUserAiRunner(sb: SupabaseClient, userId: string): AiExecutionRunner {
  return {
    async generateText(request: AiGenerateTextRequest): Promise<AiExecutionResult> {
      const candidates = await resolveExecutionCandidates(sb, userId, 'text');
      return executeWithFallback({
        candidates,
        mode: 'text',
        textRequest: request,
        onAttemptComplete: (outcome) => recordUsageAndKeyHealth(sb, userId, outcome),
      });
    },
    async transcribeAudio(request: AiTranscribeAudioRequest): Promise<AiExecutionResult> {
      const candidates = await resolveExecutionCandidates(sb, userId, 'audio');
      return executeWithFallback({
        candidates,
        mode: 'audio',
        audioRequest: request,
        onAttemptComplete: (outcome) => recordUsageAndKeyHealth(sb, userId, outcome),
      });
    },
  };
}
