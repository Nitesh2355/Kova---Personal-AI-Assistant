import { createHash, randomUUID } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ActiveAiProviderId,
  AiExecutionMeta,
  AiFallbackEntry,
  AiKeyErrorCategory,
  AiKeyStatus,
  AiProviderManagerState,
  AiProviderSettings,
  AiUsageRecord,
  MaskedAiProviderKey,
  VoiceAiProviderId,
} from '../src/shared/types.ts';
import {
  executeWithFallback,
  getLegacyGeminiApiKey,
  type AiExecutionResult,
  type AiExecutionRunner,
  type AiFailureCategory,
  type AiGenerateTextRequest,
  type AiProviderTestOutput,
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
  getCatalogModels,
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
  base_url?: string | null;
  default_model?: string | null;
  encrypted_key?: string;
  iv?: string;
  auth_tag?: string;
  enabled: boolean;
  status: AiKeyStatus;
  last_tested_at: string | null;
  last_test_valid?: boolean | null;
  last_test_message?: string | null;
  last_used_at: string | null;
  last_error: string | null;
  last_error_at?: string | null;
  last_error_category?: string | null;
  cooldown_until?: string | null;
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

interface RuntimeKeyHealth {
  status?: AiKeyStatus;
  lastTestedAt?: string | null;
  lastTestValid?: boolean | null;
  lastTestMessage?: string | null;
  lastUsedAt?: string | null;
  lastError?: string | null;
  lastErrorAt?: string | null;
  lastErrorCategory?: AiKeyErrorCategory | null;
  cooldownUntil?: string | null;
  updatedAtMs: number;
}

const MAX_KEYS_PER_USER = 20;
const MAX_FALLBACK_ENTRIES = 6;
const CORE_KEY_COLUMNS =
  'id, user_id, provider, label, masked_key, enabled, status, last_tested_at, last_used_at, last_error, created_at, updated_at';
const EXTENDED_KEY_COLUMNS =
  'id, user_id, provider, label, masked_key, base_url, default_model, enabled, status, last_tested_at, last_test_valid, last_test_message, last_used_at, last_error, last_error_at, last_error_category, cooldown_until, created_at, updated_at';

/**
 * Process-local runtime health & cooldown cache.
 * - Immediately prevents hammering exhausted quotas or unavailable keys on warm instances.
 * - Also preserves rich health metadata seamlessly if a deployment has not yet run the
 *   optional ALTER TABLE columns in supabase/schema.sql.
 */
const runtimeKeyHealthCache = new Map<string, RuntimeKeyHealth>();
let extendedSchemaAvailable: boolean | null = null;

function isCustomProviderMigrationNeededError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = error.message || '';
  return (
    msg.includes('ai_provider_keys_provider_check') ||
    msg.includes('ai_provider_settings_primary_provider_check') ||
    msg.includes('ai_usage_stats_provider_check')
  );
}

function isSchemaMismatchError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (isCustomProviderMigrationNeededError(error)) return false;
  return (
    error.code === '42703' || // PostgreSQL undefined_column
    error.code === '23514' || // PostgreSQL check_violation (old status enum)
    error.code === 'PGRST204' || // PostgREST column not found in schema cache
    Boolean(error.message?.includes('does not exist')) ||
    Boolean(error.message?.includes('Could not find the')) ||
    Boolean(error.message?.includes('ai_provider_keys_status_check'))
  );
}

function toLegacyCompatibleStatus(status: AiKeyStatus): AiKeyStatus {
  if (status === 'temporarily_unavailable' || status === 'model_error') {
    return 'error';
  }
  return status;
}

function asKeyErrorCategory(raw: unknown): AiKeyErrorCategory | null {
  switch (raw) {
    case 'auth_invalid':
    case 'quota_exhausted':
    case 'rate_limited':
    case 'timeout':
    case 'outage':
    case 'model_not_found':
    case 'model_access':
    case 'bad_request':
    case 'internal':
      return raw;
    default:
      return null;
  }
}

function failureCategoryToErrorCategory(cat?: AiFailureCategory): AiKeyErrorCategory | null {
  if (!cat || cat === 'not_configured') return null;
  return cat;
}

function inferStatusAndCategoryFromLegacyRow(row: KeyRow): {
  status: AiKeyStatus;
  category: AiKeyErrorCategory | null;
} {
  const errLower = (row.last_error || '').toLowerCase();
  if (row.status === 'error') {
    if (errLower.includes('quota') || errLower.includes('billing') || errLower.includes('credit')) {
      return { status: 'quota_exceeded', category: 'quota_exhausted' };
    }
    if (errLower.includes('rate limit')) {
      return { status: 'rate_limited', category: 'rate_limited' };
    }
    if (errLower.includes('timed out') || errLower.includes('timeout')) {
      return { status: 'temporarily_unavailable', category: 'timeout' };
    }
    if (
      errLower.includes('temporarily unavailable') ||
      errLower.includes('service or network') ||
      errLower.includes('outage') ||
      errLower.includes('network')
    ) {
      return { status: 'temporarily_unavailable', category: 'outage' };
    }
    if (errLower.includes('model') && (errLower.includes('not available') || errLower.includes('access'))) {
      return { status: 'model_error', category: 'model_not_found' };
    }
  }
  const category =
    asKeyErrorCategory(row.last_error_category) ??
    (row.status === 'invalid'
      ? 'auth_invalid'
      : row.status === 'quota_exceeded'
        ? 'quota_exhausted'
        : row.status === 'rate_limited'
          ? 'rate_limited'
          : row.status === 'temporarily_unavailable'
            ? 'outage'
            : row.status === 'model_error'
              ? 'model_not_found'
              : null);
  return { status: row.status || 'connected', category };
}

export function clearRuntimeKeyHealth(keyId: string): void {
  runtimeKeyHealthCache.delete(keyId);
}

export function setRuntimeKeyHealth(keyId: string, patch: Partial<RuntimeKeyHealth>): void {
  const prev = runtimeKeyHealthCache.get(keyId);
  runtimeKeyHealthCache.set(keyId, {
    ...prev,
    ...patch,
    updatedAtMs: Date.now(),
  });
}

export function getRuntimeKeyHealth(keyId: string): RuntimeKeyHealth | undefined {
  return runtimeKeyHealthCache.get(keyId);
}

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
  if (raw === 'openai') return 'openai';
  if (raw === 'custom') return 'custom';
  return 'gemini';
}

function asVoiceProvider(raw: unknown): VoiceAiProviderId {
  return raw === 'openai' ? 'openai' : 'gemini';
}

function makeAad(userId: string, provider: ActiveAiProviderId): string {
  return `${userId}:${provider}`;
}

function parseActiveCooldownMs(iso: string | null | undefined, nowMs: number): number | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts) || ts <= nowMs) return null;
  return ts;
}

function mapMaskedKey(row: KeyRow, nowMs = Date.now()): MaskedAiProviderKey {
  const cached = runtimeKeyHealthCache.get(row.id);
  const inferred = inferStatusAndCategoryFromLegacyRow(row);

  // Use cached in-memory state when it is newer than DB or DB lacks extended columns
  const rowUpdatedMs = Date.parse(row.updated_at || '') || 0;
  const useCachedStatus = Boolean(cached && cached.updatedAtMs >= rowUpdatedMs - 1000);

  let effectiveStatus: AiKeyStatus = row.enabled
    ? (useCachedStatus && cached?.status ? cached.status : inferred.status)
    : 'disabled';
  const lastError =
    useCachedStatus && cached?.lastError !== undefined ? cached.lastError : (row.last_error ?? null);
  const lastErrorAt =
    useCachedStatus && cached?.lastErrorAt !== undefined
      ? cached.lastErrorAt
      : (row.last_error_at ?? null);
  const lastErrorCategory =
    useCachedStatus && cached?.lastErrorCategory !== undefined
      ? cached.lastErrorCategory
      : inferred.category;
  const rawCooldown =
    useCachedStatus && cached?.cooldownUntil !== undefined
      ? cached.cooldownUntil
      : (row.cooldown_until ?? null);

  const activeCooldownMs = parseActiveCooldownMs(rawCooldown, nowMs);
  const cooldownUntil = activeCooldownMs ? new Date(activeCooldownMs).toISOString() : null;

  // If a transient rate-limit or outage cooldown has elapsed and the key was not permanently invalid,
  // don't keep flagging it as actively down (still preserve historical lastError & timestamp).
  if (
    row.enabled &&
    !activeCooldownMs &&
    rawCooldown &&
    (effectiveStatus === 'rate_limited' || effectiveStatus === 'temporarily_unavailable')
  ) {
    effectiveStatus = 'connected';
  }

  return {
    id: row.id,
    provider: asActiveProvider(row.provider),
    label: row.label,
    maskedKey: row.masked_key,
    baseUrl: row.base_url ?? null,
    defaultModel: row.default_model ?? null,
    enabled: Boolean(row.enabled),
    status: effectiveStatus,
    lastTestedAt:
      useCachedStatus && cached?.lastTestedAt !== undefined
        ? cached.lastTestedAt
        : (row.last_tested_at ?? null),
    lastTestValid:
      useCachedStatus && cached?.lastTestValid !== undefined
        ? cached.lastTestValid
        : (row.last_test_valid ?? null),
    lastTestMessage:
      useCachedStatus && cached?.lastTestMessage !== undefined
        ? cached.lastTestMessage
        : (row.last_test_message ?? null),
    lastUsedAt:
      useCachedStatus && cached?.lastUsedAt !== undefined
        ? cached.lastUsedAt
        : (row.last_used_at ?? null),
    lastError,
    lastErrorAt,
    lastErrorCategory,
    cooldownUntil,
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
  const voiceProvider = asVoiceProvider(row.voice_provider);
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

async function selectUserKeyRows(
  sb: SupabaseClient,
  userId: string,
  options?: { keyId?: string; onlyEnabled?: boolean; includeSecrets?: boolean; ascending?: boolean },
): Promise<{ data: KeyRow[]; error: { code?: string; message?: string } | null }> {
  const secretCols = options?.includeSecrets ? ', encrypted_key, iv, auth_tag' : '';
  const tryExtended = extendedSchemaAvailable !== false;

  const runQuery = async (cols: string) => {
    let q = sb.from('ai_provider_keys').select(`${cols}${secretCols}`).eq('user_id', userId);
    if (options?.keyId) q = q.eq('id', options.keyId);
    if (options?.onlyEnabled) q = q.eq('enabled', true);
    q = q.order('created_at', { ascending: options?.ascending ?? false });
    return await q;
  };

  if (tryExtended) {
    const extRes = await runQuery(EXTENDED_KEY_COLUMNS);
    if (!extRes.error) {
      extendedSchemaAvailable = true;
      return { data: (extRes.data as unknown as KeyRow[]) || [], error: null };
    }
    if (isMissingTableError(extRes.error)) {
      return { data: [], error: extRes.error };
    }
    if (isSchemaMismatchError(extRes.error)) {
      extendedSchemaAvailable = false;
    } else {
      return { data: [], error: extRes.error };
    }
  }

  const coreRes = await runQuery(CORE_KEY_COLUMNS);
  return {
    data: (coreRes.data as unknown as KeyRow[]) || [],
    error: coreRes.error,
  };
}

async function updateKeyRowSafely(
  sb: SupabaseClient,
  userId: string,
  keyId: string,
  fullPatch: Record<string, unknown>,
  returnRow = false,
): Promise<{ row: KeyRow | null; error: { code?: string; message?: string } | null }> {
  const buildLegacyPatch = (): Record<string, unknown> => {
    const legacy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fullPatch)) {
      if (
        k === 'base_url' ||
        k === 'default_model' ||
        k === 'last_test_valid' ||
        k === 'last_test_message' ||
        k === 'last_error_at' ||
        k === 'last_error_category' ||
        k === 'cooldown_until'
      ) {
        continue;
      }
      if (k === 'status' && typeof v === 'string') {
        legacy[k] = toLegacyCompatibleStatus(v as AiKeyStatus);
      } else {
        legacy[k] = v;
      }
    }
    return legacy;
  };

  const tryExtended = extendedSchemaAvailable !== false;
  if (tryExtended) {
    const q = sb.from('ai_provider_keys').update(fullPatch).eq('id', keyId).eq('user_id', userId);
    const res = returnRow ? await q.select(EXTENDED_KEY_COLUMNS).single() : await q;
    if (!res.error) {
      extendedSchemaAvailable = true;
      return { row: returnRow ? (res.data as unknown as KeyRow) : null, error: null };
    }
    if (isSchemaMismatchError(res.error)) {
      extendedSchemaAvailable = false;
    } else {
      return { row: null, error: res.error };
    }
  }

  const legacyPatch = buildLegacyPatch();
  if (Object.keys(legacyPatch).length === 0) {
    if (!returnRow) return { row: null, error: null };
    const existing = await selectUserKeyRows(sb, userId, { keyId });
    return { row: existing.data[0] ?? null, error: existing.error };
  }

  const q = sb.from('ai_provider_keys').update(legacyPatch).eq('id', keyId).eq('user_id', userId);
  const res = returnRow ? await q.select(CORE_KEY_COLUMNS).single() : await q;
  return { row: returnRow ? (res.data as unknown as KeyRow) : null, error: res.error };
}

export async function getManagerState(
  sb: SupabaseClient,
  userId: string,
): Promise<AiProviderManagerState> {
  const [keysRes, settingsRes, usageRes] = await Promise.all([
    selectUserKeyRows(sb, userId, { ascending: false }),
    sb.from('ai_provider_settings').select('*').eq('user_id', userId).maybeSingle(),
    sb
      .from('ai_usage_stats')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(40),
  ]);

  const catalogModels = {
    gemini: getCatalogModels('gemini'),
    openai: getCatalogModels('openai'),
    custom: getCatalogModels('custom'),
  };

  if (
    isMissingTableError(keysRes.error) ||
    isMissingTableError(settingsRes.error) ||
    isMissingTableError(usageRes.error)
  ) {
    return {
      keys: [],
      settings: getDefaultProviderSettings(),
      usage: [],
      catalogModels,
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
    keys: keysRes.data.map((row) => mapMaskedKey(row)),
    settings: mapSettings((settingsRes.data as SettingsRow | null) ?? null),
    usage: ((usageRes.data as UsageRow[]) || []).map(mapUsage),
    catalogModels,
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
    baseUrl?: string | null;
    defaultModel?: string | null;
    status?: AiKeyStatus;
    lastTestedAt?: string | null;
    lastTestValid?: boolean | null;
    lastTestMessage?: string | null;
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
  const status = params.status ?? 'connected';
  const sanitizedError = params.lastError ? sanitizeSecretText(params.lastError) : null;
  const sanitizedTestMsg = params.lastTestMessage ? sanitizeSecretText(params.lastTestMessage) : null;

  const corePayload = {
    user_id: userId,
    provider: params.provider,
    label: params.label.trim().slice(0, 64),
    masked_key: maskedKey,
    encrypted_key: encrypted.encryptedKey,
    iv: encrypted.iv,
    auth_tag: encrypted.authTag,
    enabled: true,
    status: toLegacyCompatibleStatus(status),
    last_tested_at: params.lastTestedAt ?? null,
    last_error: sanitizedError,
  };

  let createdRow: KeyRow | null = null;
  if (extendedSchemaAvailable !== false) {
    const extRes = await sb
      .from('ai_provider_keys')
      .insert({
        ...corePayload,
        base_url: params.provider === 'custom' ? (params.baseUrl ?? null) : null,
        default_model: params.provider === 'custom' ? (params.defaultModel ?? null) : null,
        status,
        last_test_valid: params.lastTestValid ?? null,
        last_test_message: sanitizedTestMsg,
      })
      .select(EXTENDED_KEY_COLUMNS)
      .single();

    if (!extRes.error && extRes.data) {
      extendedSchemaAvailable = true;
      createdRow = extRes.data as unknown as KeyRow;
    } else if (isCustomProviderMigrationNeededError(extRes.error)) {
      throw new Error(
        'Run supabase/migrations/20261212_custom_openai_compatible_provider.sql in Supabase SQL Editor to enable Other / Custom API keys.',
      );
    } else if (isSchemaMismatchError(extRes.error)) {
      extendedSchemaAvailable = false;
      if (params.provider === 'custom') {
        throw new Error(
          'Run supabase/migrations/20261212_custom_openai_compatible_provider.sql in Supabase SQL Editor to enable Other / Custom API keys.',
        );
      }
    } else {
      throw new Error(extRes.error?.message || 'Could not save encrypted API key.');
    }
  } else if (params.provider === 'custom') {
    throw new Error(
      'Run supabase/migrations/20261212_custom_openai_compatible_provider.sql in Supabase SQL Editor to enable Other / Custom API keys.',
    );
  }

  if (!createdRow) {
    const coreRes = await sb
      .from('ai_provider_keys')
      .insert(corePayload)
      .select(CORE_KEY_COLUMNS)
      .single();
    if (coreRes.error || !coreRes.data) {
      if (isCustomProviderMigrationNeededError(coreRes.error)) {
        throw new Error(
          'Run supabase/migrations/20261212_custom_openai_compatible_provider.sql in Supabase SQL Editor to enable Other / Custom API keys.',
        );
      }
      throw new Error(coreRes.error?.message || 'Could not save encrypted API key.');
    }
    createdRow = coreRes.data as unknown as KeyRow;
  }

  setRuntimeKeyHealth(createdRow.id, {
    status,
    lastTestedAt: params.lastTestedAt ?? null,
    lastTestValid: params.lastTestValid ?? null,
    lastTestMessage: sanitizedTestMsg,
    lastError: sanitizedError,
    lastErrorAt: sanitizedError ? new Date().toISOString() : null,
    lastErrorCategory: null,
    cooldownUntil: null,
  });

  return mapMaskedKey(createdRow);
}

export async function updateEncryptedKey(
  sb: SupabaseClient,
  userId: string,
  keyId: string,
  patch: {
    label?: string;
    apiKey?: string;
    baseUrl?: string | null;
    defaultModel?: string | null;
    enabled?: boolean;
    status?: AiKeyStatus;
    lastTestedAt?: string | null;
    lastTestValid?: boolean | null;
    lastTestMessage?: string | null;
    lastError?: string | null;
    lastErrorAt?: string | null;
    lastErrorCategory?: AiKeyErrorCategory | null;
    cooldownUntil?: string | null;
  },
): Promise<MaskedAiProviderKey> {
  const existingRes = await selectUserKeyRows(sb, userId, { keyId });
  if (existingRes.error) throw new Error(existingRes.error.message || 'Could not load API key.');
  const existing = existingRes.data[0];
  if (!existing) throw new Error('API key not found.');

  const provider = asActiveProvider(existing.provider);
  const dbPatch: Record<string, unknown> = {};
  const cachePatch: Partial<RuntimeKeyHealth> = {};

  if (patch.label !== undefined) {
    const clean = patch.label.trim().slice(0, 64);
    if (!clean) throw new Error('Key label cannot be empty.');
    dbPatch.label = clean;
  }

  if (patch.baseUrl !== undefined && provider === 'custom') {
    dbPatch.base_url = patch.baseUrl;
    dbPatch.cooldown_until = null;
    dbPatch.last_error_category = null;
    dbPatch.last_error_at = null;
    cachePatch.cooldownUntil = null;
    cachePatch.lastErrorCategory = null;
    cachePatch.lastErrorAt = null;
  }

  if (patch.defaultModel !== undefined && provider === 'custom') {
    dbPatch.default_model = patch.defaultModel;
  }

  if (patch.apiKey !== undefined) {
    const encrypted = encryptApiKey(patch.apiKey, makeAad(userId, provider));
    dbPatch.masked_key = maskApiKey(patch.apiKey);
    dbPatch.encrypted_key = encrypted.encryptedKey;
    dbPatch.iv = encrypted.iv;
    dbPatch.auth_tag = encrypted.authTag;
    // Rotating the key resets any prior quota/cooldown/runtime failure state
    dbPatch.cooldown_until = null;
    dbPatch.last_error_category = null;
    dbPatch.last_error_at = null;
    cachePatch.cooldownUntil = null;
    cachePatch.lastErrorCategory = null;
    cachePatch.lastErrorAt = null;
  }

  if (patch.enabled !== undefined) {
    dbPatch.enabled = Boolean(patch.enabled);
    if (!patch.enabled) {
      dbPatch.status = 'disabled';
      dbPatch.cooldown_until = null;
      cachePatch.status = 'disabled';
      cachePatch.cooldownUntil = null;
    } else if (patch.status === undefined && existing.status === 'disabled') {
      dbPatch.status = 'connected';
      dbPatch.cooldown_until = null;
      cachePatch.status = 'connected';
      cachePatch.cooldownUntil = null;
    }
  }

  if (patch.status !== undefined) {
    dbPatch.status = patch.status;
    cachePatch.status = patch.status;
  }

  if (patch.lastTestedAt !== undefined) {
    dbPatch.last_tested_at = patch.lastTestedAt;
    cachePatch.lastTestedAt = patch.lastTestedAt;
  }

  if (patch.lastTestValid !== undefined) {
    dbPatch.last_test_valid = patch.lastTestValid;
    cachePatch.lastTestValid = patch.lastTestValid;
  }

  if (patch.lastTestMessage !== undefined) {
    const cleanMsg = patch.lastTestMessage ? sanitizeSecretText(patch.lastTestMessage) : null;
    dbPatch.last_test_message = cleanMsg;
    cachePatch.lastTestMessage = cleanMsg;
  }

  if (patch.lastError !== undefined) {
    const cleanErr = patch.lastError ? sanitizeSecretText(patch.lastError) : null;
    dbPatch.last_error = cleanErr;
    cachePatch.lastError = cleanErr;
  }

  if (patch.lastErrorAt !== undefined) {
    dbPatch.last_error_at = patch.lastErrorAt;
    cachePatch.lastErrorAt = patch.lastErrorAt;
  }

  if (patch.lastErrorCategory !== undefined) {
    dbPatch.last_error_category = patch.lastErrorCategory;
    cachePatch.lastErrorCategory = patch.lastErrorCategory;
  }

  if (patch.cooldownUntil !== undefined) {
    dbPatch.cooldown_until = patch.cooldownUntil;
    cachePatch.cooldownUntil = patch.cooldownUntil;
  }

  const { row, error } = await updateKeyRowSafely(sb, userId, keyId, dbPatch, true);
  if (error || !row) {
    throw new Error(error?.message || 'Could not update API key.');
  }

  if (Object.keys(cachePatch).length > 0) {
    setRuntimeKeyHealth(keyId, cachePatch);
  }

  return mapMaskedKey(row);
}

/**
 * Records a manual connection test result separately from runtime inference failures.
 * Critical rule: a metadata-only test (GET /models) does NOT prove billing quota is available,
 * so if the key previously hit quota exhaustion on a real request, preserve that quota warning
 * while still recording the successful authentication check.
 */
export async function recordManualKeyTestResult(
  sb: SupabaseClient,
  userId: string,
  keyId: string,
  test: AiProviderTestOutput,
): Promise<MaskedAiProviderKey> {
  const existingRes = await selectUserKeyRows(sb, userId, { keyId });
  if (existingRes.error) throw new Error(existingRes.error.message || 'Could not load API key.');
  const existing = existingRes.data[0];
  if (!existing) throw new Error('API key not found.');

  const mappedExisting = mapMaskedKey(existing);
  const nowIso = test.testedAt || new Date().toISOString();

  if (test.valid) {
    const hasUnverifiedQuotaWarning =
      mappedExisting.status === 'quota_exceeded' && !test.checksBillingQuota;

    if (hasUnverifiedQuotaWarning) {
      // Keep the runtime quota status intact so users aren't misled by GET /models returning 200.
      // Clear cooldown ONLY if user is testing after fixing billing - wait: allow one fresh try
      // by shortening any remaining cooldown, while keeping the honest warning visible until a real request succeeds.
      return updateEncryptedKey(sb, userId, keyId, {
        lastTestedAt: nowIso,
        lastTestValid: true,
        lastTestMessage: test.message,
        cooldownUntil: null,
      });
    }

    return updateEncryptedKey(sb, userId, keyId, {
      status: mappedExisting.enabled ? 'connected' : 'disabled',
      lastTestedAt: nowIso,
      lastTestValid: true,
      lastTestMessage: test.message,
      lastError: null,
      lastErrorAt: null,
      lastErrorCategory: null,
      cooldownUntil: null,
    });
  }

  const errCategory: AiKeyErrorCategory =
    test.status === 'invalid'
      ? 'auth_invalid'
      : test.status === 'quota_exceeded'
        ? 'quota_exhausted'
        : test.status === 'rate_limited'
          ? 'rate_limited'
          : test.status === 'model_error'
            ? 'model_access'
            : 'outage';

  return updateEncryptedKey(sb, userId, keyId, {
    status: mappedExisting.enabled ? test.status : 'disabled',
    lastTestedAt: nowIso,
    lastTestValid: false,
    lastTestMessage: test.message,
    lastError: test.message,
    lastErrorAt: nowIso,
    lastErrorCategory: errCategory,
  });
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

  clearRuntimeKeyHealth(keyId);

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
): Promise<{
  provider: ActiveAiProviderId;
  apiKey: string;
  label: string;
  baseUrl: string | null;
  defaultModel: string | null;
}> {
  const res = await selectUserKeyRows(sb, userId, { keyId, includeSecrets: true });
  if (res.error) throw new Error(res.error.message || 'Could not retrieve stored key.');
  const row = res.data[0];
  if (!row) throw new Error('API key not found.');

  const provider = asActiveProvider(row.provider);
  const apiKey = decryptApiKey(
    {
      encryptedKey: row.encrypted_key || '',
      iv: row.iv || '',
      authTag: row.auth_tag || '',
    },
    makeAad(userId, provider),
  );
  return {
    provider,
    apiKey,
    label: row.label,
    baseUrl: row.base_url ?? null,
    defaultModel: row.default_model ?? null,
  };
}

export async function saveUserProviderSettings(
  sb: SupabaseClient,
  userId: string,
  input: {
    primaryProvider: ActiveAiProviderId;
    primaryKeyId: string | null;
    primaryModel: string;
    fallbackChain: AiFallbackEntry[];
    voiceProvider: VoiceAiProviderId;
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
    if (isCustomProviderMigrationNeededError(error)) {
      throw new Error(
        'Run supabase/migrations/20261212_custom_openai_compatible_provider.sql in Supabase SQL Editor to select a Custom provider as primary.',
      );
    }
    throw new Error(error?.message || 'Could not save AI provider settings.');
  }

  return mapSettings(data as SettingsRow);
}

export interface RoutableCandidateEntry {
  candidate: AiRouteCandidate;
  status: AiKeyStatus;
  cooldownUntilMs: number | null;
}

/**
 * Orders and deduplicates candidates in priority order while honoring active cooldowns:
 * - Deduplicates by provider + key fingerprint + model so the same credentials+model are never tried twice.
 * - Healthy candidates stay in exact user-configured priority order.
 * - Keys with active quota_exhausted cooldown are skipped whenever healthier alternatives exist
 *   (so exhausted quotas are never hammered repeatedly).
 * - Temporarily rate-limited / unavailable keys in cooldown are demoted behind healthy alternatives.
 * - Permanently invalid keys are skipped when healthy backups exist, or kept only if no other candidate exists.
 */
export function orderCandidatesWithCooldown(
  entries: RoutableCandidateEntry[],
  nowMs = Date.now(),
): AiRouteCandidate[] {
  const seen = new Set<string>();
  const healthy: RoutableCandidateEntry[] = [];
  const tempCooling: RoutableCandidateEntry[] = [];
  const quotaCooling: RoutableCandidateEntry[] = [];
  const invalidEntries: RoutableCandidateEntry[] = [];

  for (const entry of entries) {
    const keyFingerprint = createHash('sha256')
      .update(entry.candidate.apiKey)
      .digest('hex')
      .slice(0, 16);
    const sig = `${entry.candidate.provider}|${entry.candidate.baseUrl ?? ''}|${keyFingerprint}|${entry.candidate.model}`;
    if (seen.has(sig)) continue;
    seen.add(sig);

    const isCooling = entry.cooldownUntilMs !== null && entry.cooldownUntilMs > nowMs;

    if (entry.status === 'invalid') {
      invalidEntries.push(entry);
    } else if (isCooling && entry.status === 'quota_exceeded') {
      quotaCooling.push(entry);
    } else if (isCooling) {
      tempCooling.push(entry);
    } else {
      healthy.push(entry);
    }
  }

  tempCooling.sort((a, b) => (a.cooldownUntilMs ?? 0) - (b.cooldownUntilMs ?? 0));
  quotaCooling.sort((a, b) => (a.cooldownUntilMs ?? 0) - (b.cooldownUntilMs ?? 0));

  // Try healthy candidates in exact priority order, then brief temporary cooldowns if all healthy fail.
  // Never re-hit an exhausted quota while healthy alternatives exist.
  const activePool = [...healthy, ...tempCooling];
  if (activePool.length > 0) {
    return activePool.map((e) => e.candidate);
  }

  // If ALL configured keys are quota-cooling, allow the earliest one to attempt so the user gets
  // an accurate live quota response (or recovers if billing was just topped up).
  if (quotaCooling.length > 0) {
    return [quotaCooling[0].candidate];
  }

  // Last resort: surface the invalid-key error cleanly rather than pretending no key exists.
  return invalidEntries.slice(0, 1).map((e) => e.candidate);
}

async function resolveExecutionCandidates(
  sb: SupabaseClient,
  userId: string,
  mode: 'text' | 'audio',
): Promise<AiRouteCandidate[]> {
  const rawEntries: RoutableCandidateEntry[] = [];
  const nowMs = Date.now();

  let settings = getDefaultProviderSettings();
  let keyRows: KeyRow[] = [];

  try {
    const [settingsRes, keysRes] = await Promise.all([
      sb.from('ai_provider_settings').select('*').eq('user_id', userId).maybeSingle(),
      selectUserKeyRows(sb, userId, { onlyEnabled: true, includeSecrets: true, ascending: true }),
    ]);

    if (!isMissingTableError(settingsRes.error) && settingsRes.data) {
      settings = mapSettings(settingsRes.data as SettingsRow);
    }
    if (!isMissingTableError(keysRes.error)) {
      keyRows = keysRes.data;
    }
  } catch {
    // Fall back safely to legacy server Gemini during migration
  }

  const pickKeyRow = (provider: ActiveAiProviderId, preferredKeyId: string | null): KeyRow | null => {
    if (preferredKeyId) {
      const exact = keyRows.find((k) => k.id === preferredKeyId && asActiveProvider(k.provider) === provider);
      if (exact) return exact;
    }
    const providerRows = keyRows.filter((k) => asActiveProvider(k.provider) === provider);
    if (providerRows.length === 0) return null;

    // Prefer a healthy non-cooling key for this provider when Auto key selection is used
    const healthyFirst = providerRows.find((k) => {
      const mapped = mapMaskedKey(k, nowMs);
      return mapped.status !== 'invalid' && mapped.status !== 'quota_exceeded' && !mapped.cooldownUntil;
    });
    return healthyFirst ?? providerRows[0];
  };

  const tryDecryptEntry = (
    row: KeyRow | null,
    provider: ActiveAiProviderId,
    model: string,
  ): RoutableCandidateEntry | null => {
    if (!row || !row.encrypted_key || !row.iv || !row.auth_tag) return null;
    if (provider === 'custom' && !row.base_url) return null;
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
      const mapped = mapMaskedKey(row, nowMs);
      return {
        candidate: {
          provider,
          model,
          apiKey,
          baseUrl: provider === 'custom' ? (row.base_url ?? null) : null,
          keyId: row.id,
          label: row.label,
        },
        status: mapped.status,
        cooldownUntilMs: parseActiveCooldownMs(mapped.cooldownUntil, nowMs),
      };
    } catch {
      return null;
    }
  };

  if (mode === 'text') {
    // 1. Primary configured provider + capability-validated model
    const primaryKeyRow = pickKeyRow(settings.primaryProvider, settings.primaryKeyId);
    const primaryModel = validateModelCapability(settings.primaryProvider, settings.primaryModel, 'chat')
      .valid
      ? settings.primaryModel
      : settings.primaryProvider === 'custom' &&
          primaryKeyRow?.default_model &&
          validateModelCapability('custom', primaryKeyRow.default_model, 'chat').valid
        ? primaryKeyRow.default_model
        : getDefaultTextModelForProvider(settings.primaryProvider);
    const primaryEntry = tryDecryptEntry(primaryKeyRow, settings.primaryProvider, primaryModel);
    if (primaryEntry) {
      rawEntries.push(primaryEntry);
    }

    // 2. User-configured backup fallback chain in exact priority order
    for (const entry of settings.fallbackChain) {
      if (!entry.enabled) continue;
      const keyRow = pickKeyRow(entry.provider, entry.keyId);
      const resolvedModel = validateModelCapability(entry.provider, entry.model, 'chat').valid
        ? entry.model
        : entry.provider === 'custom' &&
            keyRow?.default_model &&
            validateModelCapability('custom', keyRow.default_model, 'chat').valid
          ? keyRow.default_model
          : null;
      if (!resolvedModel) continue;
      const resolved = tryDecryptEntry(keyRow, entry.provider, resolvedModel);
      if (resolved) {
        rawEntries.push(resolved);
      }
    }

    // 3. Legacy server GEMINI_API_KEY fallback during migration
    const legacyKey = getLegacyGeminiApiKey();
    if (legacyKey && (settings.allowLegacyFallback || rawEntries.length === 0)) {
      rawEntries.push({
        candidate: {
          provider: 'gemini',
          model: DEFAULT_GEMINI_TEXT_MODEL,
          apiKey: legacyKey,
          keyId: null,
          label: 'Server Gemini (Legacy)',
          isLegacyEnv: true,
        },
        status: 'connected',
        cooldownUntilMs: null,
      });
    }
  } else {
    // Audio transcription route: ONLY audio-capable providers/models (Gemini / OpenAI)
    const voiceKeyRow = pickKeyRow(settings.voiceProvider, settings.voiceKeyId);
    const voiceModel = validateModelCapability(settings.voiceProvider, settings.voiceModel, 'audio')
      .valid
      ? settings.voiceModel
      : getDefaultAudioModelForProvider(settings.voiceProvider);
    const primaryVoice = tryDecryptEntry(voiceKeyRow, settings.voiceProvider, voiceModel);
    if (primaryVoice) {
      rawEntries.push(primaryVoice);
    }

    // Secondary user key on the alternate audio-capable provider
    const altProvider: VoiceAiProviderId = settings.voiceProvider === 'gemini' ? 'openai' : 'gemini';
    const altKeyRow = pickKeyRow(altProvider, null);
    const altVoice = tryDecryptEntry(
      altKeyRow,
      altProvider,
      getDefaultAudioModelForProvider(altProvider),
    );
    if (altVoice) {
      rawEntries.push(altVoice);
    }

    // Temporary legacy server Gemini transcription fallback
    const legacyKey = getLegacyGeminiApiKey();
    if (legacyKey && (settings.allowLegacyFallback || rawEntries.length === 0)) {
      rawEntries.push({
        candidate: {
          provider: 'gemini',
          model: DEFAULT_GEMINI_TRANSCRIBE_MODEL,
          apiKey: legacyKey,
          keyId: null,
          label: 'Server Gemini Voice (Legacy)',
          isLegacyEnv: true,
        },
        status: 'connected',
        cooldownUntilMs: null,
      });
    }
  }

  return orderCandidatesWithCooldown(rawEntries, nowMs);
}

async function recordUsageAndKeyHealth(
  sb: SupabaseClient,
  userId: string,
  outcome: FallbackAttemptOutcome,
): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { candidate, success, usage, error } = outcome;

  // 1. Update key status/health & cooldown if a user-managed key was used.
  // Never permanently disable a key on failure, and never overwrite lastTestedAt/lastTestValid.
  if (candidate.keyId) {
    if (success) {
      setRuntimeKeyHealth(candidate.keyId, {
        status: 'connected',
        lastUsedAt: nowIso,
        lastError: null,
        lastErrorAt: null,
        lastErrorCategory: null,
        cooldownUntil: null,
      });

      await updateKeyRowSafely(sb, userId, candidate.keyId, {
        status: 'connected',
        last_used_at: nowIso,
        last_error: null,
        last_error_at: null,
        last_error_category: null,
        cooldown_until: null,
      });
    } else {
      const nextStatus = error?.keyStatusImpact ?? undefined;
      const cleanErr = sanitizeSecretText(error?.userMessage || 'Provider request failed');
      const errCategory = failureCategoryToErrorCategory(error?.failureCategory);
      const cooldownUntil =
        error && error.cooldownMs > 0 ? new Date(nowMs + error.cooldownMs).toISOString() : null;

      setRuntimeKeyHealth(candidate.keyId, {
        ...(nextStatus ? { status: nextStatus } : {}),
        lastError: cleanErr,
        lastErrorAt: nowIso,
        lastErrorCategory: errCategory,
        cooldownUntil,
      });

      await updateKeyRowSafely(sb, userId, candidate.keyId, {
        ...(nextStatus ? { status: nextStatus } : {}),
        last_error: cleanErr,
        last_error_at: nowIso,
        last_error_category: errCategory,
        cooldown_until: cooldownUntil,
      });
    }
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
 * 2. Honors active cooldowns so exhausted quotas are skipped while healthy backups exist,
 * 3. Executes with automatic fallback on quota/rate-limit/timeout/outage/model errors,
 * 4. Records real usage/token/cost metrics and restores key health cleanly on success,
 * 5. Tracks the exact actual provider & model used so endpoints report accurate fallback metadata.
 */
export function createUserAiRunner(sb: SupabaseClient, userId: string): AiExecutionRunner {
  let lastExecution: AiExecutionMeta | null = null;

  return {
    async generateText(request: AiGenerateTextRequest): Promise<AiExecutionResult> {
      const candidates = await resolveExecutionCandidates(sb, userId, 'text');
      const result = await executeWithFallback({
        candidates,
        mode: 'text',
        textRequest: request,
        onAttemptComplete: (outcome) => recordUsageAndKeyHealth(sb, userId, outcome),
      });
      lastExecution = {
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
      };
      return result;
    },
    async transcribeAudio(request: AiTranscribeAudioRequest): Promise<AiExecutionResult> {
      const candidates = await resolveExecutionCandidates(sb, userId, 'audio');
      const result = await executeWithFallback({
        candidates,
        mode: 'audio',
        audioRequest: request,
        onAttemptComplete: (outcome) => recordUsageAndKeyHealth(sb, userId, outcome),
      });
      lastExecution = {
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
      };
      return result;
    },
    getLastExecution: () => lastExecution,
  };
}
