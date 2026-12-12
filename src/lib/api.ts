import type {
  ActiveAiProviderId,
  AiActionExecutionResponse,
  AiActionProposalBundle,
  AiChatMessage,
  AiFallbackEntry,
  AiKeyTestResult,
  AiModelInfo,
  AiProviderManagerState,
  AiProviderSettings,
  AiRecommendation,
  Category,
  Habit,
  HabitLog,
  Item,
  KovaEvent,
  MaskedAiProviderKey,
  ProductivityMetrics,
  VoiceAiProviderId,
  VoiceInterpretationResult,
  VoiceLanguage,
  WeeklyReviewReport,
} from '../shared/types.ts';
import { computeHabitStats } from './productivity.ts';
import { supabase } from './supabase.ts';

const SESSION_EXPIRY_BUFFER_MS = 30_000;
const CLIENT_AI_TIMEOUT_MS = 28_000;
const JWT_STRUCTURE_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const inFlightInterpret = new Map<string, Promise<{ interpretation: VoiceInterpretationResult }>>();
let inFlightSessionRefresh: Promise<string | null> | null = null;

function isValidSessionJwt(token: string | undefined | null): token is string {
  return typeof token === 'string' && JWT_STRUCTURE_PATTERN.test(token.trim());
}

async function refreshSessionToken(): Promise<string | null> {
  if (!inFlightSessionRefresh) {
    inFlightSessionRefresh = supabase.auth
      .refreshSession()
      .then(({ data, error }) => {
        if (error) return null;
        const refreshed = data.session?.access_token?.trim();
        return isValidSessionJwt(refreshed) ? refreshed : null;
      })
      .catch(() => null)
      .finally(() => {
        inFlightSessionRefresh = null;
      });
  }
  return inFlightSessionRefresh;
}

async function getValidAccessToken(endpoint: string, forceRefresh = false): Promise<string> {
  if (forceRefresh) {
    const refreshed = await refreshSessionToken();
    if (!refreshed) {
      console.warn('[Kova AI] Session refresh failed', { endpoint, hasAccessToken: false });
      throw new Error('Your session expired. Please sign in again to use Kova AI.');
    }
    return refreshed;
  }

  const { data, error } = await supabase.auth.getSession();
  const session = !error ? data.session : null;
  const rawToken = session?.access_token?.trim();
  const currentToken = isValidSessionJwt(rawToken) ? rawToken : null;

  const expiresAtMs =
    typeof session?.expires_at === 'number' ? session.expires_at * 1000 : null;
  const isExpiringSoon =
    expiresAtMs !== null && expiresAtMs <= Date.now() + SESSION_EXPIRY_BUFFER_MS;

  if (currentToken && !isExpiringSoon) {
    return currentToken;
  }

  // Session is missing, expired, or close to expiring: attempt a safe refresh.
  const refreshed = await refreshSessionToken();
  if (refreshed) {
    return refreshed;
  }

  if (currentToken && (expiresAtMs === null || expiresAtMs > Date.now())) {
    return currentToken;
  }

  console.warn('[Kova AI] No valid Supabase session for protected request', {
    endpoint,
    hasSession: Boolean(session),
    hasAccessToken: Boolean(currentToken),
  });

  throw new Error(
    session
      ? 'Your session expired. Please sign in again to use Kova AI.'
      : 'Please sign in to use Kova AI.',
  );
}

async function sendAiRequest(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  bodyJson: string | undefined,
  accessToken: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), CLIENT_AI_TIMEOUT_MS);

  const headers = new Headers();
  if (bodyJson !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Authorization', `Bearer ${accessToken}`);

  try {
    return await fetch(url, {
      method,
      credentials: 'same-origin',
      headers,
      ...(bodyJson !== undefined ? { body: bodyJson } : {}),
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Kova AI took too long to respond. Please try again or save manually.');
    }
    throw new Error('Network error while contacting Kova AI. Check your connection and try again.');
  } finally {
    window.clearTimeout(timer);
  }
}

async function requestAi<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const bodyJson = body !== undefined ? JSON.stringify(body) : undefined;
  let token = await getValidAccessToken(url, false);
  let response = await sendAiRequest(method, url, bodyJson, token);

  // If the backend rejects with 401 (e.g. stale/rotated JWT), refresh once and retry safely.
  if (response.status === 401) {
    console.warn('[Kova AI] Auth rejected, attempting session refresh', {
      endpoint: url,
      hasAuthHeader: true,
      status: 401,
    });
    const refreshedToken = await refreshSessionToken();
    if (refreshedToken && refreshedToken !== token) {
      token = refreshedToken;
      response = await sendAiRequest(method, url, bodyJson, token);
    }
  }

  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  if (!response.ok) {
    let parsed: {
      error?: string;
      code?: string;
      source?: string;
      model?: string;
      requestId?: string;
    } | null = null;
    try {
      const rawText = await response.text();
      if (rawText.trim().startsWith('{')) {
        parsed = JSON.parse(rawText) as {
          error?: string;
          code?: string;
          source?: string;
          model?: string;
          requestId?: string;
        };
      }
    } catch {
      parsed = null;
    }

    const fallbackMessage =
      response.status === 400
        ? 'Kova AI could not process that request (HTTP 400). Please try again.'
        : response.status === 401
          ? 'Your session expired. Please sign in again to use Kova AI.'
          : response.status === 413
            ? 'The voice recording or request was too large. Try a shorter recording.'
            : response.status === 429
              ? 'Too many AI requests right now. Please wait a moment and try again.'
              : response.status === 504
                ? 'Kova AI timed out. Please try again.'
                : `Kova AI is temporarily unavailable (${response.status}). You can still save manually.`;

    const message =
      typeof parsed?.error === 'string' && parsed.error.trim().length > 0
        ? parsed.error.trim()
        : fallbackMessage;

    console.warn('[Kova AI] Request failed', {
      endpoint: url,
      status: response.status,
      source: parsed?.source ?? null,
      code: parsed?.code ?? null,
      model: parsed?.model ?? null,
      requestId: parsed?.requestId ?? response.headers.get('x-request-id') ?? null,
    });

    throw new Error(message);
  }

  if (!isJson) {
    throw new Error('Unexpected response from Kova AI service. Please try again.');
  }

  return (await response.json()) as T;
}

function postAi<T>(url: string, body: Record<string, unknown>): Promise<T> {
  return requestAi<T>('POST', url, body);
}

function serializeWorkspacePayload(params: {
  displayName?: string;
  timezone: string;
  categories: Category[];
  items: Item[];
  events?: KovaEvent[];
  habits?: Habit[];
  habitLogs?: HabitLog[];
  productivity?: ProductivityMetrics;
}) {
  const habits = (params.habits || []).map((h) => {
    const stats = computeHabitStats(h, params.habitLogs || [], params.timezone);
    return {
      id: h.id,
      name: h.name,
      targetDaysPerWeek: h.targetDaysPerWeek,
      active: h.active,
      currentStreak: stats.currentStreak,
      weeklyCompleted: stats.weeklyCompleted,
    };
  });

  const events = (params.events || []).slice(0, 80).map((ev) => ({
    id: ev.id,
    title: ev.title,
    location: ev.location || '',
    eventDate: ev.eventDate,
    eventTime: ev.eventTime,
    reminderEnabled: ev.reminderEnabled,
    reminderPreset: ev.reminderPreset,
    reminderAt: ev.reminderAt,
    description: ev.description ? ev.description.slice(0, 200) : '',
    links: (ev.links || []).slice(0, 6),
  }));

  return {
    displayName: params.displayName,
    timezone: params.timezone,
    categories: params.categories.slice(0, 50).map((c) => ({
      id: c.id,
      name: c.name,
      isSystemInbox: c.isSystemInbox,
    })),
    items: params.items.slice(0, 120).map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description ? item.description.slice(0, 140) : '',
      itemType: item.itemType,
      status: item.status,
      categoryId: item.categoryId,
      isFavourite: item.isFavourite,
      dueAt: item.dueAt,
      completedAt: item.completedAt,
      createdAt: item.createdAt,
    })),
    events,
    habits,
    productivity: params.productivity
      ? {
          hasEnoughData: params.productivity.hasEnoughData,
          overallScore: params.productivity.overallScore,
          todayScore: params.productivity.todayScore,
          weeklyScore: params.productivity.weeklyScore,
          monthlyScore: params.productivity.monthlyScore,
          completedThisWeek: params.productivity.completedThisWeek,
          completedThisMonth: params.productivity.completedThisMonth,
          pendingTasks: params.productivity.pendingTasks,
          overdueTasks: params.productivity.overdueTasks,
          activeDaysLast7: params.productivity.activeDaysLast7,
          habitConsistencyPercent: params.productivity.habitConsistencyPercent,
        }
      : undefined,
    clientNowIso: new Date().toISOString(),
  };
}

export const aiApi = {
  async transcribeAudio(
    audioBase64: string,
    mimeType: string,
    voiceLanguage: VoiceLanguage,
  ): Promise<{
    transcript: string;
    provider?: ActiveAiProviderId;
    model?: string;
    fallbackUsed?: boolean;
  }> {
    return postAi('/api/ai/transcribe', { audioBase64, mimeType, voiceLanguage });
  },

  async interpretCommand(params: {
    transcript: string;
    timezone: string;
    voiceLanguage: VoiceLanguage;
    categories: Category[];
    recentItems: Item[];
  }): Promise<{
    interpretation: VoiceInterpretationResult;
    provider?: ActiveAiProviderId;
    model?: string;
    fallbackUsed?: boolean;
  }> {
    const key = `${params.voiceLanguage}|${params.timezone}|${params.transcript.trim().toLowerCase()}`;
    const existing = inFlightInterpret.get(key);
    if (existing) return existing;

    const promise = postAi<{
      interpretation: VoiceInterpretationResult;
      provider?: ActiveAiProviderId;
      model?: string;
      fallbackUsed?: boolean;
    }>('/api/ai/interpret', {
      transcript: params.transcript,
      timezone: params.timezone,
      voiceLanguage: params.voiceLanguage,
      categories: params.categories.slice(0, 50).map((c) => ({ id: c.id, name: c.name })),
      recentItems: params.recentItems.slice(0, 35).map((item) => ({
        id: item.id,
        title: item.title,
        itemType: item.itemType,
        status: item.status,
        categoryId: item.categoryId,
        dueAt: item.dueAt,
      })),
      clientNowIso: new Date().toISOString(),
    }).finally(() => {
      inFlightInterpret.delete(key);
    });

    inFlightInterpret.set(key, promise);
    return promise;
  },

  async chat(params: {
    message: string;
    history: AiChatMessage[];
    conversationSummary?: string;
    olderMessagesToSummarize?: Array<{ role: 'user' | 'assistant'; content: string }>;
    displayName?: string;
    timezone: string;
    voiceLanguage: VoiceLanguage;
    categories: Category[];
    items: Item[];
    events?: KovaEvent[];
    habits?: Habit[];
    habitLogs?: HabitLog[];
    productivity?: ProductivityMetrics;
    weeklyReviewContext?: string;
  }): Promise<{
    reply: string;
    actionProposal?: AiActionProposalBundle | null;
    updatedSummary?: string | null;
    provider?: ActiveAiProviderId;
    model?: string;
    fallbackUsed?: boolean;
  }> {
    return postAi('/api/ai/chat', {
      message: params.message,
      history: params.history.slice(-15).map((m) => ({ role: m.role, content: m.content })),
      ...(params.conversationSummary?.trim()
        ? { conversationSummary: params.conversationSummary.trim().slice(0, 1200) }
        : {}),
      ...(params.olderMessagesToSummarize && params.olderMessagesToSummarize.length > 0
        ? {
            olderMessagesToSummarize: params.olderMessagesToSummarize
              .slice(0, 12)
              .map((m) => ({ role: m.role, content: m.content.slice(0, 1000) })),
          }
        : {}),
      voiceLanguage: params.voiceLanguage,
      weeklyReviewContext: params.weeklyReviewContext,
      ...serializeWorkspacePayload(params),
    });
  },

  async executeActions(params: {
    proposal: AiActionProposalBundle;
    approvedActionIds: string[];
  }): Promise<AiActionExecutionResponse> {
    return postAi('/api/ai/actions/execute', {
      proposal: params.proposal,
      approvedActionIds: params.approvedActionIds,
    });
  },

  async generateRecommendations(params: {
    displayName?: string;
    timezone: string;
    categories: Category[];
    items: Item[];
    habits?: Habit[];
    habitLogs?: HabitLog[];
    productivity?: ProductivityMetrics;
    dismissedTitles?: string[];
  }): Promise<{
    recommendations: AiRecommendation[];
    provider?: ActiveAiProviderId;
    model?: string;
    fallbackUsed?: boolean;
  }> {
    return postAi('/api/ai/recommendations', {
      dismissedTitles: params.dismissedTitles || [],
      ...serializeWorkspacePayload(params),
    });
  },

  async refineRecommendation(params: {
    recommendation: AiRecommendation;
    instruction: string;
    timezone: string;
    categories: Category[];
    items: Item[];
  }): Promise<{
    recommendation: AiRecommendation;
    assistantNote: string;
    provider?: ActiveAiProviderId;
    model?: string;
    fallbackUsed?: boolean;
  }> {
    return postAi('/api/ai/recommendations/refine', {
      recommendation: params.recommendation,
      instruction: params.instruction,
      timezone: params.timezone,
      categories: params.categories.slice(0, 50).map((c) => ({
        id: c.id,
        name: c.name,
        isSystemInbox: c.isSystemInbox,
      })),
      items: params.items.slice(0, 120).map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description ? item.description.slice(0, 140) : '',
        itemType: item.itemType,
        status: item.status,
        categoryId: item.categoryId,
        isFavourite: item.isFavourite,
        dueAt: item.dueAt,
      })),
      clientNowIso: new Date().toISOString(),
    });
  },

  async generateWeeklyReview(params: {
    displayName?: string;
    timezone: string;
    categories: Category[];
    items: Item[];
    habits?: Habit[];
    habitLogs?: HabitLog[];
    productivity?: ProductivityMetrics;
  }): Promise<{
    review: WeeklyReviewReport;
    provider?: ActiveAiProviderId;
    model?: string;
    fallbackUsed?: boolean;
  }> {
    return postAi('/api/ai/weekly-review', serializeWorkspacePayload(params));
  },
};

export const aiSettingsApi = {
  async getState(): Promise<AiProviderManagerState> {
    return requestAi<AiProviderManagerState>('GET', '/api/ai/keys');
  },

  async testKey(params: {
    provider: ActiveAiProviderId;
    apiKey: string;
    baseUrl?: string;
    defaultModel?: string;
  }): Promise<{ test: AiKeyTestResult }> {
    return requestAi<{ test: AiKeyTestResult }>('POST', '/api/ai/keys', {
      action: 'test',
      provider: params.provider,
      apiKey: params.apiKey,
      ...(params.baseUrl !== undefined ? { baseUrl: params.baseUrl } : {}),
      ...(params.defaultModel !== undefined ? { defaultModel: params.defaultModel } : {}),
    });
  },

  async testSavedKey(keyId: string): Promise<{ test: AiKeyTestResult; key: MaskedAiProviderKey }> {
    return requestAi<{ test: AiKeyTestResult; key: MaskedAiProviderKey }>('POST', '/api/ai/keys', {
      action: 'test_saved',
      keyId,
    });
  },

  async addKey(params: {
    provider: ActiveAiProviderId;
    label: string;
    apiKey: string;
    baseUrl?: string;
    defaultModel?: string;
    verifyBeforeSave?: boolean;
  }): Promise<{ key: MaskedAiProviderKey }> {
    return requestAi<{ key: MaskedAiProviderKey }>('POST', '/api/ai/keys', {
      action: 'create',
      provider: params.provider,
      label: params.label,
      apiKey: params.apiKey,
      ...(params.baseUrl !== undefined ? { baseUrl: params.baseUrl } : {}),
      ...(params.defaultModel !== undefined ? { defaultModel: params.defaultModel } : {}),
      verifyBeforeSave: params.verifyBeforeSave ?? true,
    });
  },

  async updateKey(params: {
    keyId: string;
    label?: string;
    enabled?: boolean;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
    verifyBeforeSave?: boolean;
  }): Promise<{ key: MaskedAiProviderKey }> {
    return requestAi<{ key: MaskedAiProviderKey }>('PATCH', '/api/ai/keys', {
      keyId: params.keyId,
      ...(params.label !== undefined ? { label: params.label } : {}),
      ...(params.enabled !== undefined ? { enabled: params.enabled } : {}),
      ...(params.apiKey !== undefined ? { apiKey: params.apiKey } : {}),
      ...(params.baseUrl !== undefined ? { baseUrl: params.baseUrl } : {}),
      ...(params.defaultModel !== undefined ? { defaultModel: params.defaultModel } : {}),
      ...(params.verifyBeforeSave !== undefined
        ? { verifyBeforeSave: params.verifyBeforeSave }
        : {}),
    });
  },

  async deleteKey(keyId: string): Promise<{ ok: boolean; id: string }> {
    return requestAi<{ ok: boolean; id: string }>('DELETE', '/api/ai/keys', { keyId });
  },

  async saveSettings(settings: {
    primaryProvider: ActiveAiProviderId;
    primaryKeyId: string | null;
    primaryModel: string;
    fallbackChain: AiFallbackEntry[];
    voiceProvider: VoiceAiProviderId;
    voiceKeyId: string | null;
    voiceModel: string;
    allowLegacyFallback: boolean;
  }): Promise<{ settings: AiProviderSettings }> {
    return requestAi<{ settings: AiProviderSettings }>('PUT', '/api/ai/config', settings);
  },

  async listModels(params: {
    provider: ActiveAiProviderId;
    keyId?: string | null;
    baseUrl?: string;
    defaultModel?: string;
  }): Promise<{ provider: ActiveAiProviderId; models: AiModelInfo[]; source: 'live' | 'catalog' }> {
    return requestAi<{
      provider: ActiveAiProviderId;
      models: AiModelInfo[];
      source: 'live' | 'catalog';
    }>('POST', '/api/ai/models', {
      provider: params.provider,
      ...(params.keyId ? { keyId: params.keyId } : {}),
      ...(params.baseUrl ? { baseUrl: params.baseUrl } : {}),
      ...(params.defaultModel ? { defaultModel: params.defaultModel } : {}),
    });
  },
};
