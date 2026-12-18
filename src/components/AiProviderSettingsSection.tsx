import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { aiSettingsApi } from '../lib/api.ts';
import type {
  ActiveAiProviderId,
  AiFallbackEntry,
  AiKeyStatus,
  AiKeyTestResult,
  AiModelInfo,
  AiProviderManagerState,
  AiProviderSettings,
  MaskedAiProviderKey,
  VoiceAiProviderId,
} from '../shared/types.ts';

interface AiProviderSettingsSectionProps {
  onNotify: (title: string, subtitle?: string) => void;
}

type ManagerTab = 'keys' | 'routing' | 'usage';

const PROVIDER_META: Record<
  ActiveAiProviderId,
  { name: string; shortName: string; keyPlaceholder: string; defaultText: string; defaultAudio: string }
> = {
  gemini: {
    name: 'Google Gemini',
    shortName: 'Gemini',
    keyPlaceholder: 'AIza...',
    defaultText: 'gemini-4-hydrogen',
    defaultAudio: 'gemini-3.5-transcribe',
  },
  openai: {
    name: 'OpenAI GPT',
    shortName: 'OpenAI',
    keyPlaceholder: 'sk-...',
    defaultText: 'gpt-4o-mini',
    defaultAudio: 'gpt-4o-mini-transcribe',
  },
  custom: {
    name: 'Other / Custom API Key',
    shortName: 'Custom',
    keyPlaceholder: 'Paste your API key...',
    defaultText: 'gpt-4o-mini',
    defaultAudio: 'gemini-3.5-transcribe',
  },
};

const CUSTOM_PROVIDER_PRESETS: Array<{
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
}> = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
  },
  {
    id: 'mistral',
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
  },
  {
    id: 'together',
    name: 'Together',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'openai/gpt-oss-20b',
  },
];

function formatEndpointHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function statusPresentation(status: AiKeyStatus): {
  label: string;
  toneClass: string;
  isPermanentFailure: boolean;
} {
  switch (status) {
    case 'connected':
      return {
        label: 'Connected',
        toneClass: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12 border-emerald-500/25',
        isPermanentFailure: false,
      };
    case 'temporarily_unavailable':
      return {
        label: 'Temporarily unavailable',
        toneClass: 'text-amber-600 dark:text-amber-300 bg-amber-500/12 border-amber-500/25',
        isPermanentFailure: false,
      };
    case 'quota_exceeded':
      return {
        label: 'Quota exhausted',
        toneClass: 'text-amber-600 dark:text-amber-300 bg-amber-500/12 border-amber-500/25',
        isPermanentFailure: false,
      };
    case 'rate_limited':
      return {
        label: 'Rate limited',
        toneClass: 'text-amber-600 dark:text-amber-300 bg-amber-500/12 border-amber-500/25',
        isPermanentFailure: false,
      };
    case 'model_error':
      return {
        label: 'Model unavailable',
        toneClass: 'text-amber-600 dark:text-amber-300 bg-amber-500/12 border-amber-500/25',
        isPermanentFailure: false,
      };
    case 'invalid':
      return {
        label: 'Invalid key',
        toneClass: 'text-rose-600 dark:text-rose-400 bg-rose-500/12 border-rose-500/25',
        isPermanentFailure: true,
      };
    case 'disabled':
      return {
        label: 'Disabled',
        toneClass: 'text-ink-faint bg-canvas border-edge',
        isPermanentFailure: false,
      };
    default:
      return {
        label: 'Temporarily unavailable',
        toneClass: 'text-amber-600 dark:text-amber-300 bg-amber-500/12 border-amber-500/25',
        isPermanentFailure: false,
      };
  }
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Never';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(ts));
}

function formatCooldownRemaining(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts) || ts <= Date.now()) return null;
  const diffSec = Math.ceil((ts - Date.now()) / 1000);
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.ceil(diffSec / 60);
  return `${diffMin}m`;
}

function formatTokens(val: number | null): string {
  if (val === null) return 'Not reported';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return String(val);
}

function formatUsd(val: number | null): string {
  if (val === null) return 'Pricing n/a';
  if (val === 0) return '$0.00';
  if (val < 0.0001) return '<$0.0001';
  if (val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(3)}`;
}

// Lightweight client cache so navigating to/from Settings does not trigger redundant API calls
// or external provider health checks on every render/mount.
const SETTINGS_CACHE_TTL_MS = 30_000;
let cachedManagerState: { data: AiProviderManagerState; fetchedAt: number } | null = null;
let cachedModelsByProvider: Record<ActiveAiProviderId, AiModelInfo[]> = {
  gemini: [],
  openai: [],
  custom: [],
};
let cachedModelsSource: Record<ActiveAiProviderId, 'live' | 'catalog'> = {
  gemini: 'catalog',
  openai: 'catalog',
  custom: 'catalog',
};

export function AiProviderSettingsSection({ onNotify }: AiProviderSettingsSectionProps) {
  const [activeTab, setActiveTab] = useState<ManagerTab>('keys');
  const [loading, setLoading] = useState(!cachedManagerState);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, setState] = useState<AiProviderManagerState | null>(
    cachedManagerState?.data ?? null,
  );

  // Catalog / live-synced models per provider (populated from catalog on load; live fetch is manual only)
  const [modelsByProvider, setModelsByProvider] = useState<Record<ActiveAiProviderId, AiModelInfo[]>>(
    () =>
      cachedModelsByProvider.gemini.length > 0 ||
      cachedModelsByProvider.openai.length > 0 ||
      cachedModelsByProvider.custom.length > 0
        ? cachedModelsByProvider
        : cachedManagerState?.data.catalogModels
          ? {
              gemini: cachedManagerState.data.catalogModels.gemini ?? [],
              openai: cachedManagerState.data.catalogModels.openai ?? [],
              custom: cachedManagerState.data.catalogModels.custom ?? [],
            }
          : { gemini: [], openai: [], custom: [] },
  );
  const [modelsSource, setModelsSource] = useState<Record<ActiveAiProviderId, 'live' | 'catalog'>>(
    () => cachedModelsSource,
  );
  const [refreshingModels, setRefreshingModels] = useState<ActiveAiProviderId | null>(null);

  // Add new key form state (kept strictly in memory, cleared on submit)
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [newProvider, setNewProvider] = useState<ActiveAiProviderId>('gemini');
  const [newLabel, setNewLabel] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [newBaseUrl, setNewBaseUrl] = useState('');
  const [newDefaultModel, setNewDefaultModel] = useState('');
  const [showNewKey, setShowNewKey] = useState(false);
  const [testingNewKey, setTestingNewKey] = useState(false);
  const [newKeyTest, setNewKeyTest] = useState<AiKeyTestResult | null>(null);
  const [savingNewKey, setSavingNewKey] = useState(false);

  // Inline key edit / rotate / delete / re-test state
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editRotateKey, setEditRotateKey] = useState('');
  const [editBaseUrl, setEditBaseUrl] = useState('');
  const [editDefaultModel, setEditDefaultModel] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [togglingKeyId, setTogglingKeyId] = useState<string | null>(null);
  const [confirmDeleteKeyId, setConfirmDeleteKeyId] = useState<string | null>(null);
  const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null);

  // Routing & Fallback draft state
  const [draftSettings, setDraftSettings] = useState<AiProviderSettings | null>(
    cachedManagerState?.data.settings ?? null,
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [routingError, setRoutingError] = useState<string | null>(null);

  const updateCachedState = useCallback(
    (updater: (prev: AiProviderManagerState | null) => AiProviderManagerState | null) => {
      setState((prev) => {
        const next = updater(prev);
        if (next) {
          cachedManagerState = { data: next, fetchedAt: Date.now() };
        }
        return next;
      });
    },
    [],
  );

  const loadModelsForProvider = useCallback(
    async (provider: ActiveAiProviderId, keyId?: string | null) => {
      setRefreshingModels(provider);
      try {
        const res = await aiSettingsApi.listModels({ provider, keyId });
        setModelsByProvider((prev) => {
          const next = { ...prev, [provider]: res.models };
          cachedModelsByProvider = next;
          return next;
        });
        setModelsSource((prev) => {
          const next = { ...prev, [provider]: res.source };
          cachedModelsSource = next;
          return next;
        });
      } catch {
        // Keep current catalog if live refresh fails
      } finally {
        setRefreshingModels((prev) => (prev === provider ? null : prev));
      }
    },
    [],
  );

  // Safe DB-only status load: NEVER runs external Gemini/OpenAI provider checks automatically.
  const loadManagerState = useCallback(async (force = false) => {
    if (
      !force &&
      cachedManagerState &&
      Date.now() - cachedManagerState.fetchedAt < SETTINGS_CACHE_TTL_MS
    ) {
      setState(cachedManagerState.data);
      setDraftSettings((prev) => prev ?? cachedManagerState!.data.settings);
      if (cachedManagerState.data.catalogModels) {
        setModelsByProvider((prev) => ({
          gemini: prev.gemini.length > 0 ? prev.gemini : cachedManagerState!.data.catalogModels!.gemini ?? [],
          openai: prev.openai.length > 0 ? prev.openai : cachedManagerState!.data.catalogModels!.openai ?? [],
          custom: prev.custom.length > 0 ? prev.custom : cachedManagerState!.data.catalogModels!.custom ?? [],
        }));
      }
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const data = await aiSettingsApi.getState();
      cachedManagerState = { data, fetchedAt: Date.now() };
      setState(data);
      setDraftSettings(data.settings);

      if (data.catalogModels) {
        setModelsByProvider((prev) => {
          const next = {
            gemini: prev.gemini.length > 0 ? prev.gemini : data.catalogModels!.gemini ?? [],
            openai: prev.openai.length > 0 ? prev.openai : data.catalogModels!.openai ?? [],
            custom: prev.custom.length > 0 ? prev.custom : data.catalogModels!.custom ?? [],
          };
          cachedModelsByProvider = next;
          return next;
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load AI provider settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadManagerState(false);
  }, [loadManagerState]);

  const keys = state?.keys ?? [];
  const enabledKeysByProvider = useMemo(
    () => ({
      gemini: keys.filter((k) => k.provider === 'gemini' && k.enabled),
      openai: keys.filter((k) => k.provider === 'openai' && k.enabled),
      custom: keys.filter((k) => k.provider === 'custom' && k.enabled),
    }),
    [keys],
  );

  const chatModelsByProvider = useMemo(() => {
    const discoveredCustom = modelsByProvider.custom.filter((m) => m.supportsChat && m.supportsJson);
    const seenCustom = new Set(discoveredCustom.map((m) => m.id));
    const savedCustomDefaults: AiModelInfo[] = [];
    for (const k of keys) {
      if (k.provider === 'custom' && k.defaultModel && !seenCustom.has(k.defaultModel)) {
        seenCustom.add(k.defaultModel);
        savedCustomDefaults.push({
          id: k.defaultModel,
          provider: 'custom',
          displayName: k.defaultModel,
          supportsChat: true,
          supportsJson: true,
          supportsAudio: false,
          availability: 'supported',
          pricingPer1M: null,
        });
      }
    }

    return {
      gemini: modelsByProvider.gemini.filter((m) => m.supportsChat && m.supportsJson),
      openai: modelsByProvider.openai.filter((m) => m.supportsChat && m.supportsJson),
      custom: [...savedCustomDefaults, ...discoveredCustom],
    };
  }, [modelsByProvider, keys]);

  const audioModelsByProvider = useMemo(
    () => ({
      gemini: modelsByProvider.gemini.filter((m) => m.supportsAudio),
      openai: modelsByProvider.openai.filter((m) => m.supportsAudio),
    }),
    [modelsByProvider],
  );

  const providerSummaryStatus = useMemo(() => {
    const compute = (pid: ActiveAiProviderId): 'connected' | 'attention' | 'legacy' | 'none' => {
      const providerKeys = keys.filter((k) => k.provider === pid && k.enabled);
      if (providerKeys.some((k) => k.status === 'connected')) return 'connected';
      if (providerKeys.length > 0) return 'attention';
      if (pid === 'gemini' && Boolean(state?.legacyGeminiConfigured)) return 'legacy';
      return 'none';
    };
    return {
      gemini: compute('gemini'),
      openai: compute('openai'),
      custom: compute('custom'),
    };
  }, [keys, state?.legacyGeminiConfigured]);

  const resolveDefaultModelForProvider = useCallback(
    (provider: ActiveAiProviderId, keyId: string | null): string => {
      if (provider === 'custom') {
        const selectedKey =
          (keyId ? enabledKeysByProvider.custom.find((k) => k.id === keyId) : null) ??
          enabledKeysByProvider.custom[0];
        if (selectedKey?.defaultModel) return selectedKey.defaultModel;
      }
      return chatModelsByProvider[provider][0]?.id ?? PROVIDER_META[provider].defaultText;
    },
    [enabledKeysByProvider, chatModelsByProvider],
  );

  const handleTestNewKey = async () => {
    if (!newApiKey.trim() || testingNewKey) return;
    if (newProvider === 'custom' && !newBaseUrl.trim()) return;
    setTestingNewKey(true);
    setNewKeyTest(null);
    try {
      const { test } = await aiSettingsApi.testKey({
        provider: newProvider,
        apiKey: newApiKey.trim(),
        ...(newProvider === 'custom'
          ? {
              baseUrl: newBaseUrl.trim(),
              ...(newDefaultModel.trim() ? { defaultModel: newDefaultModel.trim() } : {}),
            }
          : {}),
      });
      setNewKeyTest(test);
      if (test.valid && test.availableModels.length > 0) {
        setModelsByProvider((prev) => {
          const next = { ...prev, [newProvider]: test.availableModels };
          cachedModelsByProvider = next;
          return next;
        });
        setModelsSource((prev) => {
          const next = { ...prev, [newProvider]: 'live' as const };
          cachedModelsSource = next;
          return next;
        });
        if (newProvider === 'custom' && !newDefaultModel.trim()) {
          setNewDefaultModel(test.availableModels[0].id);
        }
      }
    } catch (err) {
      setNewKeyTest({
        valid: false,
        provider: newProvider,
        status: 'error',
        message: err instanceof Error ? err.message : 'Could not validate API key.',
        availableModels: [],
      });
    } finally {
      setTestingNewKey(false);
    }
  };

  const handleSaveNewKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim() || !newApiKey.trim() || savingNewKey) return;
    if (newProvider === 'custom' && !newBaseUrl.trim()) return;
    setSavingNewKey(true);
    try {
      const { key } = await aiSettingsApi.addKey({
        provider: newProvider,
        label: newLabel.trim(),
        apiKey: newApiKey.trim(),
        ...(newProvider === 'custom'
          ? {
              baseUrl: newBaseUrl.trim(),
              ...(newDefaultModel.trim() ? { defaultModel: newDefaultModel.trim() } : {}),
            }
          : {}),
        verifyBeforeSave: true,
      });
      // Immediately clear plaintext secret from component memory
      setNewApiKey('');
      setNewLabel('');
      setNewBaseUrl('');
      setNewDefaultModel('');
      setNewKeyTest(null);
      setShowNewKey(false);
      setAddFormOpen(false);
      updateCachedState((prev) => (prev ? { ...prev, keys: [key, ...prev.keys] } : prev));
      onNotify('API key encrypted & saved', `${key.label} (${key.maskedKey})`);
    } catch (err) {
      onNotify(
        'Could not save key',
        err instanceof Error ? err.message : 'Check your API key and server configuration.',
      );
    } finally {
      setSavingNewKey(false);
    }
  };

  const handleRetestKey = async (key: MaskedAiProviderKey) => {
    if (testingKeyId) return;
    setTestingKeyId(key.id);
    try {
      const { test, key: updated } = await aiSettingsApi.testSavedKey(key.id);
      updateCachedState((prev) =>
        prev ? { ...prev, keys: prev.keys.map((k) => (k.id === key.id ? updated : k)) } : prev,
      );
      if (test.valid && test.availableModels.length > 0) {
        setModelsByProvider((prev) => {
          const next = { ...prev, [key.provider]: test.availableModels };
          cachedModelsByProvider = next;
          return next;
        });
        setModelsSource((prev) => {
          const next = { ...prev, [key.provider]: 'live' as const };
          cachedModelsSource = next;
          return next;
        });
      }
      onNotify(test.valid ? 'Connection test passed' : 'Connection test failed', test.message);
    } catch (err) {
      onNotify('Connection test failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleToggleKeyEnabled = async (key: MaskedAiProviderKey) => {
    if (togglingKeyId) return;
    setTogglingKeyId(key.id);
    try {
      const { key: updated } = await aiSettingsApi.updateKey({
        keyId: key.id,
        enabled: !key.enabled,
      });
      updateCachedState((prev) =>
        prev ? { ...prev, keys: prev.keys.map((k) => (k.id === key.id ? updated : k)) } : prev,
      );
      onNotify(updated.enabled ? 'Key enabled' : 'Key disabled', updated.label);
    } catch (err) {
      onNotify('Update failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setTogglingKeyId(null);
    }
  };

  const handleSaveEditKey = async (key: MaskedAiProviderKey) => {
    if (!editLabel.trim() || savingEdit) return;
    if (key.provider === 'custom' && !editBaseUrl.trim()) return;
    setSavingEdit(true);
    try {
      const { key: updated } = await aiSettingsApi.updateKey({
        keyId: key.id,
        label: editLabel.trim(),
        ...(key.provider === 'custom'
          ? {
              baseUrl: editBaseUrl.trim(),
              defaultModel: editDefaultModel.trim(),
            }
          : {}),
        ...(editRotateKey.trim()
          ? { apiKey: editRotateKey.trim(), verifyBeforeSave: true }
          : {}),
      });
      updateCachedState((prev) =>
        prev ? { ...prev, keys: prev.keys.map((k) => (k.id === key.id ? updated : k)) } : prev,
      );
      setEditingKeyId(null);
      setEditRotateKey('');
      setEditBaseUrl('');
      setEditDefaultModel('');
      onNotify('API key updated', updated.label);
    } catch (err) {
      onNotify('Could not update key', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteKey = async (key: MaskedAiProviderKey) => {
    if (deletingKeyId) return;
    setDeletingKeyId(key.id);
    try {
      await aiSettingsApi.deleteKey(key.id);
      updateCachedState((prev) =>
        prev ? { ...prev, keys: prev.keys.filter((k) => k.id !== key.id) } : prev,
      );
      setConfirmDeleteKeyId(null);
      onNotify('API key deleted', key.label);
    } catch (err) {
      onNotify('Delete failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setDeletingKeyId(null);
    }
  };

  const handleAddFallback = () => {
    if (!draftSettings) return;
    const candidateProviders: ActiveAiProviderId[] = ['gemini', 'openai', 'custom'].filter(
      (p) => p !== draftSettings.primaryProvider,
    ) as ActiveAiProviderId[];
    const preferredProvider: ActiveAiProviderId =
      candidateProviders.find((p) => enabledKeysByProvider[p].length > 0) ??
      candidateProviders[0] ??
      draftSettings.primaryProvider;
    const defaultKey = enabledKeysByProvider[preferredProvider][0]?.id ?? null;
    const defaultModel = resolveDefaultModelForProvider(preferredProvider, defaultKey);

    const nextEntry: AiFallbackEntry = {
      id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      provider: preferredProvider,
      keyId: defaultKey,
      model: defaultModel,
      enabled: true,
    };
    setDraftSettings({
      ...draftSettings,
      fallbackChain: [...draftSettings.fallbackChain, nextEntry].slice(0, 5),
    });
  };

  const handleMoveFallback = (index: number, direction: -1 | 1) => {
    if (!draftSettings) return;
    const target = index + direction;
    if (target < 0 || target >= draftSettings.fallbackChain.length) return;
    const next = [...draftSettings.fallbackChain];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setDraftSettings({ ...draftSettings, fallbackChain: next });
  };

  const handleUpdateFallback = (index: number, patch: Partial<AiFallbackEntry>) => {
    if (!draftSettings) return;
    const next = draftSettings.fallbackChain.map((entry, idx) => {
      if (idx !== index) return entry;
      const merged = { ...entry, ...patch };
      if (patch.provider && patch.provider !== entry.provider) {
        merged.keyId = enabledKeysByProvider[patch.provider][0]?.id ?? null;
        merged.model = resolveDefaultModelForProvider(patch.provider, merged.keyId);
      } else if (patch.keyId !== undefined && merged.provider === 'custom') {
        const pickedKey = enabledKeysByProvider.custom.find((k) => k.id === patch.keyId);
        if (pickedKey?.defaultModel) {
          merged.model = pickedKey.defaultModel;
        }
      }
      return merged;
    });
    setDraftSettings({ ...draftSettings, fallbackChain: next });
  };

  const handleRemoveFallback = (index: number) => {
    if (!draftSettings) return;
    setDraftSettings({
      ...draftSettings,
      fallbackChain: draftSettings.fallbackChain.filter((_, i) => i !== index),
    });
  };

  const handleSaveRouting = async () => {
    if (!draftSettings || savingSettings) return;
    setSavingSettings(true);
    setRoutingError(null);
    try {
      const { settings } = await aiSettingsApi.saveSettings({
        primaryProvider: draftSettings.primaryProvider,
        primaryKeyId: draftSettings.primaryKeyId,
        primaryModel: draftSettings.primaryModel,
        fallbackChain: draftSettings.fallbackChain,
        voiceProvider: draftSettings.voiceProvider,
        voiceKeyId: draftSettings.voiceKeyId,
        voiceModel: draftSettings.voiceModel,
        allowLegacyFallback: draftSettings.allowLegacyFallback,
      });
      updateCachedState((prev) => (prev ? { ...prev, settings } : prev));
      setDraftSettings(settings);
      onNotify(
        'AI routing saved',
        `Primary: ${PROVIDER_META[settings.primaryProvider].shortName} (${settings.primaryModel})`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save AI routing settings.';
      setRoutingError(msg);
      onNotify('Could not save routing', msg);
    } finally {
      setSavingSettings(false);
    }
  };

  const primaryChatModels = draftSettings ? chatModelsByProvider[draftSettings.primaryProvider] : [];
  const voiceAudioModels = draftSettings ? audioModelsByProvider[draftSettings.voiceProvider] : [];

  return (
    <section className="rounded-2xl bg-surface border border-edge p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Cpu className="w-4 h-4 text-accent-soft" />
          <div>
            <h2 className="text-sm font-semibold text-ink">AI Providers &amp; API Keys</h2>
            <p className="text-[11px] text-ink-muted">
              Encrypted server-side keys, model routing, automatic fallback, and usage.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadManagerState(true)}
          title="Reload saved status without calling external AI APIs"
          className="h-8 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-edge text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-accent-soft' : ''}`} />
          <span>Refresh status</span>
        </button>
      </div>

      {/* Connected provider status strip */}
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        {(['gemini', 'openai', 'custom'] as ActiveAiProviderId[]).map((pid) => {
          const summary = providerSummaryStatus[pid];
          return (
            <span
              key={pid}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium ${
                summary === 'connected'
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                  : summary === 'attention'
                    ? 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-300'
                    : summary === 'legacy'
                      ? 'bg-[#8215F5]/10 border-[#8215F5]/25 text-accent-soft'
                      : 'bg-canvas border-edge text-ink-faint'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  summary === 'connected'
                    ? 'bg-emerald-500'
                    : summary === 'attention'
                      ? 'bg-amber-500'
                      : summary === 'legacy'
                        ? 'bg-[#8215F5]'
                        : 'bg-ink-faint/50'
                }`}
              />
              {PROVIDER_META[pid].shortName}:{' '}
              {summary === 'connected'
                ? 'Ready'
                : summary === 'attention'
                  ? 'Needs attention'
                  : summary === 'legacy'
                    ? 'Server fallback'
                    : 'Not connected'}
            </span>
          );
        })}
        <span className="inline-flex items-center gap-1 text-ink-faint px-1">
          <ShieldCheck className="w-3.5 h-3.5 text-accent-soft" />
          AES-256-GCM server encrypted
        </span>
      </div>

      {/* Setup notices (non-blocking) */}
      {state && !state.tablesReady && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200/90">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
          <p className="leading-relaxed">
            Run the new AI Provider tables from <code className="font-mono">supabase/schema.sql</code>{' '}
            in Supabase SQL Editor to store encrypted API keys and custom routing. Kova continues
            working via the legacy server Gemini fallback in the meantime.
          </p>
        </div>
      )}

      {state && state.tablesReady && !state.encryptionConfigured && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200/90">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
          <p className="leading-relaxed">
            Server <code className="font-mono">ENCRYPTION_SECRET</code> is not configured yet. Add
            a 32-byte random secret in Vercel environment variables before saving user API keys.
          </p>
        </div>
      )}

      {loadError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400">
          {loadError}
        </div>
      )}

      {/* Sub-navigation: Keys | Models & Fallback | Usage */}
      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-canvas border border-edge">
        {(
          [
            { id: 'keys', label: 'API Keys', icon: KeyRound },
            { id: 'routing', label: 'Models & Fallback', icon: Layers },
            { id: 'usage', label: 'Usage', icon: BarChart3 },
          ] as Array<{ id: ManagerTab; label: string; icon: typeof KeyRound }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-9 px-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#8215F5] text-white'
                  : 'text-ink-muted hover:text-ink hover:bg-tint'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading && !state ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-ink-muted">
          <Loader2 className="w-4 h-4 animate-spin text-accent-soft" />
          <span>Loading AI provider settings…</span>
        </div>
      ) : (
        <>
          {/* TAB 1: API KEYS */}
          {activeTab === 'keys' && (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-ink-muted">
                  Add Gemini, OpenAI, or any OpenAI-compatible custom API key. Keys are encrypted on
                  the server and never shown in full again.
                </p>
                {!addFormOpen && (
                  <button
                    type="button"
                    disabled={!state?.tablesReady || !state?.encryptionConfigured}
                    onClick={() => {
                      setAddFormOpen(true);
                      setNewKeyTest(null);
                    }}
                    className="h-8 px-3 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add key</span>
                  </button>
                )}
              </div>

              {/* Add new API key form */}
              {addFormOpen && (
                <form
                  onSubmit={(e) => void handleSaveNewKey(e)}
                  className="rounded-xl bg-canvas border border-edge-strong p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-ink">Connect a new API key</p>
                    <button
                      type="button"
                      onClick={() => {
                        setAddFormOpen(false);
                        setNewApiKey('');
                        setNewBaseUrl('');
                        setNewDefaultModel('');
                        setNewKeyTest(null);
                      }}
                      aria-label="Close add key form"
                      className="w-6 h-6 rounded-md text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-ink-muted mb-1">
                        Provider
                      </label>
                      <select
                        value={newProvider}
                        onChange={(e) => {
                          setNewProvider(e.target.value as ActiveAiProviderId);
                          setNewKeyTest(null);
                        }}
                        className="w-full h-9 px-3 rounded-lg bg-surface border border-edge-strong text-xs text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
                      >
                        <option value="gemini">Google Gemini</option>
                        <option value="openai">OpenAI GPT</option>
                        <option value="custom">Other / Custom API Key</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-ink-muted mb-1">
                        Custom key name
                      </label>
                      <input
                        type="text"
                        value={newLabel}
                        onChange={(e) => setNewLabel(e.target.value)}
                        placeholder={
                          newProvider === 'openai'
                            ? 'e.g. Work OpenAI'
                            : newProvider === 'custom'
                              ? 'e.g. OpenRouter or DeepSeek'
                              : 'e.g. Personal Gemini'
                        }
                        maxLength={64}
                        required
                        className="w-full h-9 px-3 rounded-lg bg-surface border border-edge-strong text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                      />
                    </div>
                  </div>

                  {newProvider === 'custom' && (
                    <div className="rounded-lg bg-surface/70 border border-edge p-3 space-y-2.5">
                      <div className="space-y-1.5">
                        <span className="block text-[11px] font-medium text-ink-muted">
                          Quick presets (OpenAI-compatible)
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {CUSTOM_PROVIDER_PRESETS.map((preset) => {
                            const selected = newBaseUrl.trim() === preset.baseUrl;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => {
                                  setNewBaseUrl(preset.baseUrl);
                                  setNewDefaultModel(preset.defaultModel);
                                  if (
                                    !newLabel.trim() ||
                                    CUSTOM_PROVIDER_PRESETS.some((p) => p.name === newLabel.trim())
                                  ) {
                                    setNewLabel(preset.name);
                                  }
                                  setNewKeyTest(null);
                                }}
                                className={`h-7 px-2.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-[#8215F5]/15 border-[#8215F5]/50 text-accent-soft'
                                    : 'bg-canvas hover:bg-elevated border-edge text-ink-soft hover:text-ink'
                                }`}
                              >
                                {preset.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-ink-muted mb-1">
                            API Base URL (HTTPS)
                          </label>
                          <input
                            type="url"
                            value={newBaseUrl}
                            onChange={(e) => {
                              setNewBaseUrl(e.target.value);
                              setNewKeyTest(null);
                            }}
                            placeholder="https://openrouter.ai/api/v1"
                            required
                            className="w-full h-9 px-3 rounded-lg bg-surface border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-ink-muted mb-1">
                            Default Model ID
                          </label>
                          <input
                            type="text"
                            value={newDefaultModel}
                            onChange={(e) => {
                              setNewDefaultModel(e.target.value);
                              setNewKeyTest(null);
                            }}
                            placeholder="e.g. deepseek-chat or openai/gpt-4o-mini"
                            maxLength={120}
                            className="w-full h-9 px-3 rounded-lg bg-surface border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                          />
                        </div>
                      </div>
                      <p className="text-[10.5px] text-ink-faint leading-snug">
                        Works with OpenRouter, Groq, DeepSeek, xAI, Mistral, Together, NVIDIA, or any
                        HTTPS OpenAI-compatible chat completions API.
                      </p>
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-medium text-ink-muted mb-1">
                      API Key
                    </label>
                    <div className="relative flex items-center">
                      <input
                        type={showNewKey ? 'text' : 'password'}
                        value={newApiKey}
                        onChange={(e) => {
                          setNewApiKey(e.target.value);
                          setNewKeyTest(null);
                        }}
                        placeholder={PROVIDER_META[newProvider].keyPlaceholder}
                        autoComplete="off"
                        spellCheck={false}
                        required
                        className="w-full h-9 pl-3 pr-9 rounded-lg bg-surface border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewKey((v) => !v)}
                        aria-label={showNewKey ? 'Hide key' : 'Show key while typing'}
                        className="absolute right-2 w-6 h-6 rounded-md text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                      >
                        {showNewKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {newKeyTest && (
                    <div
                      className={`rounded-lg px-3 py-2 border text-xs flex items-start gap-2 ${
                        newKeyTest.valid
                          ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {newKeyTest.valid ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <span>{newKeyTest.message}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={
                        !newApiKey.trim() ||
                        (newProvider === 'custom' && !newBaseUrl.trim()) ||
                        testingNewKey ||
                        savingNewKey
                      }
                      onClick={() => void handleTestNewKey()}
                      className="h-9 px-3 rounded-lg bg-surface hover:bg-elevated border border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
                    >
                      {testingNewKey ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-soft" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-accent-soft" />
                      )}
                      <span>Test key</span>
                    </button>
                    <button
                      type="submit"
                      disabled={
                        !newLabel.trim() ||
                        !newApiKey.trim() ||
                        (newProvider === 'custom' && !newBaseUrl.trim()) ||
                        savingNewKey ||
                        testingNewKey
                      }
                      className="h-9 px-4 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {savingNewKey ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      <span>Verify &amp; save</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Saved keys list */}
              {keys.length === 0 ? (
                <div className="rounded-xl bg-canvas border border-edge p-4 text-center space-y-1.5">
                  <KeyRound className="w-5 h-5 text-ink-faint mx-auto" />
                  <p className="text-xs font-medium text-ink-soft">No personal API keys saved yet</p>
                  <p className="text-[11px] text-ink-muted">
                    Add your Gemini, OpenAI, or any custom OpenAI-compatible API key to choose
                    models, enable fallback, and track your own usage.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {keys.map((key) => {
                    const badge = statusPresentation(key.enabled ? key.status : 'disabled');
                    const isEditing = editingKeyId === key.id;
                    const isDeletingConfirm = confirmDeleteKeyId === key.id;

                    return (
                      <div
                        key={key.id}
                        className="rounded-xl bg-canvas border border-edge p-3.5 space-y-2.5"
                      >
                        {isEditing ? (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-[11px] text-ink-muted mb-1">
                                  Key name
                                </label>
                                <input
                                  type="text"
                                  value={editLabel}
                                  onChange={(e) => setEditLabel(e.target.value)}
                                  maxLength={64}
                                  className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs text-ink focus:outline-none focus:border-[#8215F5]"
                                />
                              </div>
                                <div>
                                  <label className="block text-[11px] text-ink-muted mb-1">
                                    Replace key (optional)
                                  </label>
                                  <input
                                    type="password"
                                    value={editRotateKey}
                                    onChange={(e) => setEditRotateKey(e.target.value)}
                                    placeholder="Leave blank to keep current key"
                                    autoComplete="off"
                                    className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                                  />
                                </div>
                              </div>
                              {key.provider === 'custom' && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <div>
                                    <label className="block text-[11px] text-ink-muted mb-1">
                                      API Base URL (HTTPS)
                                    </label>
                                    <input
                                      type="url"
                                      value={editBaseUrl}
                                      onChange={(e) => setEditBaseUrl(e.target.value)}
                                      placeholder="https://openrouter.ai/api/v1"
                                      className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] text-ink-muted mb-1">
                                      Default Model ID
                                    </label>
                                    <input
                                      type="text"
                                      value={editDefaultModel}
                                      onChange={(e) => setEditDefaultModel(e.target.value)}
                                      placeholder="e.g. deepseek-chat"
                                      maxLength={120}
                                      className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                                    />
                                  </div>
                                </div>
                              )}
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingKeyId(null);
                                    setEditRotateKey('');
                                    setEditBaseUrl('');
                                    setEditDefaultModel('');
                                  }}
                                  className="h-8 px-3 rounded-lg bg-surface border border-edge text-xs text-ink-muted hover:text-ink cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    !editLabel.trim() ||
                                    (key.provider === 'custom' && !editBaseUrl.trim()) ||
                                    savingEdit
                                  }
                                  onClick={() => void handleSaveEditKey(key)}
                                  className="h-8 px-3 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                                >
                                  {savingEdit && <Loader2 className="w-3 h-3 animate-spin" />}
                                  <span>Save changes</span>
                                </button>
                              </div>
                            </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-ink truncate">
                                    {key.label}
                                  </span>
                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-surface border border-edge text-ink-muted">
                                    {PROVIDER_META[key.provider].shortName}
                                  </span>
                                  <span
                                    className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md border ${badge.toneClass}`}
                                  >
                                    {badge.label}
                                  </span>
                                </div>
                                {key.provider === 'custom' && (key.baseUrl || key.defaultModel) && (
                                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-ink-muted">
                                    {formatEndpointHost(key.baseUrl) && (
                                      <span className="inline-flex items-center gap-1 font-mono">
                                        <Globe className="w-3 h-3 text-ink-faint shrink-0" />
                                        {formatEndpointHost(key.baseUrl)}
                                      </span>
                                    )}
                                    {key.defaultModel && (
                                      <span className="font-mono text-ink-faint truncate max-w-[220px]">
                                        Model: {key.defaultModel}
                                      </span>
                                    )}
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-faint">
                                  <span className="font-mono text-ink-muted">{key.maskedKey}</span>
                                  <span>
                                    Auth test: {formatShortTime(key.lastTestedAt)}
                                    {key.lastTestValid === true
                                      ? ' (OK)'
                                      : key.lastTestValid === false
                                        ? ' (Failed)'
                                        : ''}
                                  </span>
                                  <span>Last success: {formatShortTime(key.lastUsedAt)}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={testingKeyId === key.id}
                                  onClick={() => void handleRetestKey(key)}
                                  title="Test API key connection manually"
                                  className="h-7 px-2 rounded-lg bg-surface hover:bg-elevated border border-edge text-[11px] text-ink-soft hover:text-ink inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {testingKeyId === key.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin text-accent-soft" />
                                  ) : (
                                    <RefreshCw className="w-3 h-3 text-accent-soft" />
                                  )}
                                  <span className="hidden sm:inline">Test connection</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={togglingKeyId === key.id}
                                  onClick={() => void handleToggleKeyEnabled(key)}
                                  title={key.enabled ? 'Disable key' : 'Enable key'}
                                  className="h-7 px-2 rounded-lg bg-surface hover:bg-elevated border border-edge text-[11px] text-ink-soft hover:text-ink cursor-pointer disabled:opacity-50"
                                >
                                  {key.enabled ? 'Disable' : 'Enable'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingKeyId(key.id);
                                    setEditLabel(key.label);
                                    setEditRotateKey('');
                                    setEditBaseUrl(key.baseUrl ?? '');
                                    setEditDefaultModel(key.defaultModel ?? '');
                                    setConfirmDeleteKeyId(null);
                                  }}
                                  aria-label={`Edit ${key.label}`}
                                  title="Edit or rotate key"
                                  className="w-7 h-7 rounded-lg bg-surface hover:bg-elevated border border-edge text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKeyId(key.id)}
                                  aria-label={`Delete ${key.label}`}
                                  title="Delete key"
                                  className="w-7 h-7 rounded-lg bg-surface hover:bg-rose-500/10 border border-edge text-ink-muted hover:text-rose-500 flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {(() => {
                              const cooldownLeft = formatCooldownRemaining(key.cooldownUntil);
                              if (!cooldownLeft) return null;
                              return (
                                <p className="text-[11px] text-amber-600 dark:text-amber-300 leading-snug">
                                  Cooldown active ({cooldownLeft} remaining) - Kova automatically
                                  routes to healthy backup models instead of retrying this key.
                                </p>
                              );
                            })()}

                            {key.lastError && (
                              <div
                                className={`rounded-lg px-2.5 py-2 border text-[11px] leading-snug space-y-1 ${
                                  badge.isPermanentFailure
                                    ? 'bg-rose-500/8 border-rose-500/25 text-rose-600 dark:text-rose-400'
                                    : 'bg-amber-500/8 border-amber-500/25 text-amber-800 dark:text-amber-200/90'
                                }`}
                              >
                                <p>
                                  <span className="font-medium">
                                    Latest request error
                                    {key.lastErrorAt ? ` (${formatShortTime(key.lastErrorAt)})` : ''}:
                                  </span>{' '}
                                  {key.lastError}
                                </p>
                                {key.provider === 'openai' && key.status === 'quota_exceeded' && (
                                  <p className="text-[10.5px] opacity-90">
                                    Note: A connection test can still pass when OpenAI API billing
                                    credits are depleted because listing models does not consume
                                    tokens. Add prepaid API credits in OpenAI Platform or set Gemini
                                    as your primary/backup provider.
                                  </p>
                                )}
                              </div>
                            )}

                            {isDeletingConfirm && (
                              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 flex items-center justify-between gap-2">
                                <span className="text-xs text-rose-500 dark:text-rose-400">
                                  Permanently delete &ldquo;{key.label}&rdquo;?
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deletingKeyId === key.id}
                                    onClick={() => void handleDeleteKey(key)}
                                    className="h-7 px-2.5 rounded-md bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                                  >
                                    {deletingKeyId === key.id ? 'Deleting…' : 'Delete'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKeyId(null)}
                                    className="h-7 px-2 rounded-md text-xs text-ink-muted hover:text-ink cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-ink-faint">
                Supports Google Gemini, OpenAI GPT, and any OpenAI-compatible custom API provider
                (OpenRouter, Groq, DeepSeek, xAI, Mistral, Together, or your own HTTPS gateway).
              </p>
            </div>
          )}

          {/* TAB 2: MODELS & AUTOMATIC FALLBACK */}
          {activeTab === 'routing' && draftSettings && (
            <div className="space-y-4">
              {/* Primary provider & default model */}
              <div className="rounded-xl bg-canvas border border-edge p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-ink">Primary AI Model</p>
                    <p className="text-[11px] text-ink-muted">
                      Used by default for Kova chat, task interpretation, recommendations, and
                      weekly reviews.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={refreshingModels === draftSettings.primaryProvider}
                    onClick={() =>
                      void loadModelsForProvider(
                        draftSettings.primaryProvider,
                        draftSettings.primaryKeyId ??
                          enabledKeysByProvider[draftSettings.primaryProvider][0]?.id ??
                          null,
                      )
                    }
                    className="h-7 px-2.5 rounded-lg bg-surface hover:bg-elevated border border-edge text-[11px] text-ink-muted hover:text-ink inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${
                        refreshingModels === draftSettings.primaryProvider
                          ? 'animate-spin text-accent-soft'
                          : ''
                      }`}
                    />
                    <span>
                      {modelsSource[draftSettings.primaryProvider] === 'live'
                        ? 'Synced'
                        : 'Fetch models'}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">Provider</label>
                    <select
                      value={draftSettings.primaryProvider}
                      onChange={(e) => {
                        const nextProvider = e.target.value as ActiveAiProviderId;
                        const nextKey = enabledKeysByProvider[nextProvider][0]?.id ?? null;
                        const nextModel = resolveDefaultModelForProvider(nextProvider, nextKey);
                        setDraftSettings({
                          ...draftSettings,
                          primaryProvider: nextProvider,
                          primaryKeyId: nextKey,
                          primaryModel: nextModel,
                        });
                      }}
                      className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
                    >
                      <option value="gemini">Google Gemini</option>
                      <option value="openai">OpenAI GPT</option>
                      <option value="custom">Other / Custom API</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">API Key</label>
                    <select
                      value={draftSettings.primaryKeyId ?? ''}
                      onChange={(e) => {
                        const nextKeyId = e.target.value || null;
                        const pickedCustom =
                          draftSettings.primaryProvider === 'custom' && nextKeyId
                            ? enabledKeysByProvider.custom.find((k) => k.id === nextKeyId)
                            : null;
                        setDraftSettings({
                          ...draftSettings,
                          primaryKeyId: nextKeyId,
                          ...(pickedCustom?.defaultModel
                            ? { primaryModel: pickedCustom.defaultModel }
                            : {}),
                        });
                      }}
                      className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
                    >
                      <option value="">
                        {enabledKeysByProvider[draftSettings.primaryProvider].length > 0
                          ? 'Auto (first enabled key)'
                          : draftSettings.primaryProvider === 'gemini' && state?.legacyGeminiConfigured
                            ? 'Legacy server Gemini key'
                            : 'No enabled key'}
                      </option>
                      {enabledKeysByProvider[draftSettings.primaryProvider].map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.label} ({k.maskedKey})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">Default Model</label>
                    {draftSettings.primaryProvider === 'custom' ? (
                      <>
                        <input
                          type="text"
                          list="kova-custom-primary-models"
                          value={draftSettings.primaryModel}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, primaryModel: e.target.value })
                          }
                          placeholder="e.g. deepseek-chat"
                          maxLength={120}
                          className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                        />
                        <datalist id="kova-custom-primary-models">
                          {primaryChatModels.map((m) => (
                            <option key={m.id} value={m.id} />
                          ))}
                        </datalist>
                      </>
                    ) : (
                      <select
                        value={draftSettings.primaryModel}
                        onChange={(e) =>
                          setDraftSettings({ ...draftSettings, primaryModel: e.target.value })
                        }
                        className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
                      >
                        {primaryChatModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName} {m.availability === 'verified' ? '(Verified)' : ''}
                          </option>
                        ))}
                        {!primaryChatModels.some((m) => m.id === draftSettings.primaryModel) && (
                          <option value={draftSettings.primaryModel}>
                            {draftSettings.primaryModel}
                          </option>
                        )}
                      </select>
                    )}
                  </div>
                </div>
              </div>

              {/* Automatic Backup Fallback Chain */}
              <div className="rounded-xl bg-canvas border border-edge p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-ink">Automatic Backup Models</p>
                    <p className="text-[11px] text-ink-muted">
                      Tried in order on quota exhaustion, temporary rate limits, timeouts, or
                      outages. Never retries invalid keys.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={draftSettings.fallbackChain.length >= 5}
                    onClick={handleAddFallback}
                    className="h-7 px-2.5 rounded-lg bg-surface hover:bg-elevated border border-edge-strong text-[11px] font-medium text-ink inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-45"
                  >
                    <Plus className="w-3 h-3 text-accent-soft" />
                    <span>Add backup</span>
                  </button>
                </div>

                {draftSettings.fallbackChain.length === 0 ? (
                  <p className="text-[11px] text-ink-faint">
                    No backup models configured. Add a second provider or backup key for automatic
                    failover.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {draftSettings.fallbackChain.map((entry, idx) => {
                      const entryModels = chatModelsByProvider[entry.provider];
                      const entryKeys = enabledKeysByProvider[entry.provider];
                      return (
                        <div
                          key={entry.id}
                          className="rounded-lg bg-surface border border-edge p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-accent-soft">
                              Backup #{idx + 1}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveFallback(idx, -1)}
                                aria-label="Move backup up"
                                className="w-6 h-6 rounded-md bg-canvas hover:bg-elevated border border-edge text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer disabled:opacity-35"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === draftSettings.fallbackChain.length - 1}
                                onClick={() => handleMoveFallback(idx, 1)}
                                aria-label="Move backup down"
                                className="w-6 h-6 rounded-md bg-canvas hover:bg-elevated border border-edge text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer disabled:opacity-35"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateFallback(idx, { enabled: !entry.enabled })
                                }
                                className={`h-6 px-2 rounded-md border text-[10px] font-medium cursor-pointer ${
                                  entry.enabled
                                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                                    : 'bg-canvas border-edge text-ink-faint'
                                }`}
                              >
                                {entry.enabled ? 'On' : 'Off'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveFallback(idx)}
                                aria-label="Remove backup"
                                className="w-6 h-6 rounded-md text-ink-muted hover:text-rose-500 flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <select
                              value={entry.provider}
                              onChange={(e) =>
                                handleUpdateFallback(idx, {
                                  provider: e.target.value as ActiveAiProviderId,
                                })
                              }
                              className="h-8 px-2 rounded-lg bg-canvas border border-edge-strong text-xs text-ink cursor-pointer"
                            >
                              <option value="gemini">Google Gemini</option>
                              <option value="openai">OpenAI GPT</option>
                              <option value="custom">Other / Custom API</option>
                            </select>

                            <select
                              value={entry.keyId ?? ''}
                              onChange={(e) =>
                                handleUpdateFallback(idx, { keyId: e.target.value || null })
                              }
                              className="h-8 px-2 rounded-lg bg-canvas border border-edge-strong text-xs text-ink cursor-pointer"
                            >
                              <option value="">
                                {entryKeys.length > 0 ? 'Auto key' : 'No key for provider'}
                              </option>
                              {entryKeys.map((k) => (
                                <option key={k.id} value={k.id}>
                                  {k.label} ({k.maskedKey})
                                </option>
                              ))}
                            </select>

                            {entry.provider === 'custom' ? (
                              <>
                                <input
                                  type="text"
                                  list={`kova-custom-fb-${entry.id}`}
                                  value={entry.model}
                                  onChange={(e) =>
                                    handleUpdateFallback(idx, { model: e.target.value })
                                  }
                                  placeholder="Model ID"
                                  maxLength={120}
                                  className="h-8 px-2 rounded-lg bg-canvas border border-edge-strong text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                                />
                                <datalist id={`kova-custom-fb-${entry.id}`}>
                                  {entryModels.map((m) => (
                                    <option key={m.id} value={m.id} />
                                  ))}
                                </datalist>
                              </>
                            ) : (
                              <select
                                value={entry.model}
                                onChange={(e) =>
                                  handleUpdateFallback(idx, { model: e.target.value })
                                }
                                className="h-8 px-2 rounded-lg bg-canvas border border-edge-strong text-xs text-ink cursor-pointer"
                              >
                                {entryModels.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.displayName}
                                  </option>
                                ))}
                                {!entryModels.some((m) => m.id === entry.model) && (
                                  <option value={entry.model}>{entry.model}</option>
                                )}
                              </select>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Separate Audio / Voice Transcription Provider */}
              <div className="rounded-xl bg-canvas border border-edge p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Mic className="w-3.5 h-3.5 text-accent-soft" />
                  <div>
                    <p className="text-xs font-semibold text-ink">Voice Transcription Provider</p>
                    <p className="text-[11px] text-ink-muted">
                      Only audio-capable models are selectable here for Hindi, English, and
                      Hinglish voice capture.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">Provider</label>
                    <select
                      value={draftSettings.voiceProvider}
                      onChange={(e) => {
                        const nextProvider = e.target.value as VoiceAiProviderId;
                        const nextKey = enabledKeysByProvider[nextProvider][0]?.id ?? null;
                        const nextModel =
                          audioModelsByProvider[nextProvider][0]?.id ??
                          PROVIDER_META[nextProvider].defaultAudio;
                        setDraftSettings({
                          ...draftSettings,
                          voiceProvider: nextProvider,
                          voiceKeyId: nextKey,
                          voiceModel: nextModel,
                        });
                      }}
                      className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs text-ink cursor-pointer"
                    >
                      <option value="gemini">Google Gemini Audio</option>
                      <option value="openai">OpenAI Audio</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">API Key</label>
                    <select
                      value={draftSettings.voiceKeyId ?? ''}
                      onChange={(e) =>
                        setDraftSettings({
                          ...draftSettings,
                          voiceKeyId: e.target.value || null,
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs text-ink cursor-pointer"
                    >
                      <option value="">
                        {enabledKeysByProvider[draftSettings.voiceProvider].length > 0
                          ? 'Auto (first enabled key)'
                          : draftSettings.voiceProvider === 'gemini' && state?.legacyGeminiConfigured
                            ? 'Legacy server Gemini key'
                            : 'No enabled key'}
                      </option>
                      {enabledKeysByProvider[draftSettings.voiceProvider].map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.label} ({k.maskedKey})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-ink-muted mb-1">Voice Model</label>
                    <select
                      value={draftSettings.voiceModel}
                      onChange={(e) =>
                        setDraftSettings({ ...draftSettings, voiceModel: e.target.value })
                      }
                      className="w-full h-9 px-2.5 rounded-lg bg-surface border border-edge-strong text-xs text-ink cursor-pointer"
                    >
                      {voiceAudioModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName}
                        </option>
                      ))}
                      {!voiceAudioModels.some((m) => m.id === draftSettings.voiceModel) && (
                        <option value={draftSettings.voiceModel}>{draftSettings.voiceModel}</option>
                      )}
                    </select>
                  </div>
                </div>
              </div>

              {/* Legacy server Gemini fallback switch */}
              <div className="flex items-center justify-between gap-4 pt-1">
                <div>
                  <p className="text-xs font-medium text-ink-soft">
                    Allow server Gemini fallback during migration
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    Uses the server&apos;s GEMINI_API_KEY as a last-resort backup if your personal
                    keys are unavailable.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draftSettings.allowLegacyFallback}
                  onClick={() =>
                    setDraftSettings({
                      ...draftSettings,
                      allowLegacyFallback: !draftSettings.allowLegacyFallback,
                    })
                  }
                  className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                    draftSettings.allowLegacyFallback ? 'bg-[#8215F5]' : 'bg-edge-strong'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                      draftSettings.allowLegacyFallback ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {routingError && (
                <p className="text-xs text-rose-500 dark:text-rose-400">{routingError}</p>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingSettings || !state?.tablesReady}
                  onClick={() => void handleSaveRouting()}
                  className="h-9 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {savingSettings ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Save model &amp; fallback settings</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: USAGE & COST */}
          {activeTab === 'usage' && (
            <div className="space-y-3">
              <p className="text-xs text-ink-muted">
                Recorded server-side usage per provider and model. Token counts and costs are shown
                only when reported by the provider with reliable model pricing.
              </p>

              {!state || state.usage.length === 0 ? (
                <div className="rounded-xl bg-canvas border border-edge p-4 text-center space-y-1">
                  <BarChart3 className="w-5 h-5 text-ink-faint mx-auto" />
                  <p className="text-xs font-medium text-ink-soft">No AI usage recorded yet</p>
                  <p className="text-[11px] text-ink-muted">
                    Chat with Kova AI or run voice capture to see real request counts and token
                    usage here.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {state.usage.map((row) => (
                    <div
                      key={row.id}
                      className="rounded-xl bg-canvas border border-edge p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-surface border border-edge text-accent-soft">
                            {PROVIDER_META[row.provider].shortName}
                          </span>
                          <span className="text-xs font-semibold text-ink font-mono truncate">
                            {row.model}
                          </span>
                        </div>
                        <span className="text-[11px] text-ink-faint tabular-nums">
                          Last success: {formatShortTime(row.lastSuccessAt)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        <div className="rounded-lg bg-surface border border-edge px-2.5 py-1.5">
                          <p className="text-ink-faint">Requests</p>
                          <p className="font-semibold text-ink tabular-nums">
                            {row.requestCount}{' '}
                            <span className="font-normal text-ink-faint">
                              ({row.errorCount} err)
                            </span>
                          </p>
                        </div>
                        <div className="rounded-lg bg-surface border border-edge px-2.5 py-1.5">
                          <p className="text-ink-faint">Input tokens</p>
                          <p className="font-semibold text-ink tabular-nums">
                            {formatTokens(row.inputTokens)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-surface border border-edge px-2.5 py-1.5">
                          <p className="text-ink-faint">Output tokens</p>
                          <p className="font-semibold text-ink tabular-nums">
                            {formatTokens(row.outputTokens)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-surface border border-edge px-2.5 py-1.5">
                          <p className="text-ink-faint">Est. cost</p>
                          <p className="font-semibold text-ink tabular-nums">
                            {formatUsd(row.estimatedCostUsd)}
                          </p>
                        </div>
                      </div>

                      {row.lastError && (
                        <p className="text-[11px] text-rose-500 dark:text-rose-400 leading-snug">
                          Latest error ({formatShortTime(row.lastErrorAt)}): {row.lastError}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
