import type {
  AiChatMessage,
  AiRecommendation,
  Category,
  Habit,
  HabitLog,
  Item,
  ProductivityMetrics,
  VoiceInterpretationResult,
  VoiceLanguage,
  WeeklyReviewReport,
} from '../shared/types.ts';
import { computeHabitStats } from './productivity.ts';
import { supabase } from './supabase.ts';

async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Please sign in to use Kova AI.');
  }
  return token;
}

const CLIENT_AI_TIMEOUT_MS = 28_000;
const inFlightInterpret = new Map<string, Promise<{ interpretation: VoiceInterpretationResult }>>();

async function postAi<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const token = await getAccessToken();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), CLIENT_AI_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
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

  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  if (!response.ok) {
    let message =
      response.status === 401
        ? 'Your session expired. Please sign in again to use Kova AI.'
        : response.status === 413
          ? 'The voice recording or request was too large. Try a shorter recording.'
          : response.status === 429
            ? 'Too many AI requests right now. Please wait a moment and try again.'
            : response.status === 504
              ? 'Kova AI timed out. Please try again.'
              : `Kova AI is temporarily unavailable (${response.status}). You can still save manually.`;
    if (isJson) {
      try {
        const parsed = (await response.json()) as { error?: string };
        if (parsed?.error) message = parsed.error;
      } catch {
        // keep friendly fallback
      }
    }
    throw new Error(message);
  }

  if (!isJson) {
    throw new Error('Unexpected response from Kova AI service. Please try again.');
  }

  return (await response.json()) as T;
}

function serializeWorkspacePayload(params: {
  displayName?: string;
  timezone: string;
  categories: Category[];
  items: Item[];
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
  ): Promise<{ transcript: string }> {
    return postAi('/api/ai/transcribe', { audioBase64, mimeType, voiceLanguage });
  },

  async interpretCommand(params: {
    transcript: string;
    timezone: string;
    voiceLanguage: VoiceLanguage;
    categories: Category[];
    recentItems: Item[];
  }): Promise<{ interpretation: VoiceInterpretationResult }> {
    const key = `${params.voiceLanguage}|${params.timezone}|${params.transcript.trim().toLowerCase()}`;
    const existing = inFlightInterpret.get(key);
    if (existing) return existing;

    const promise = postAi<{ interpretation: VoiceInterpretationResult }>('/api/ai/interpret', {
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
    displayName?: string;
    timezone: string;
    voiceLanguage: VoiceLanguage;
    categories: Category[];
    items: Item[];
    habits?: Habit[];
    habitLogs?: HabitLog[];
    productivity?: ProductivityMetrics;
    weeklyReviewContext?: string;
  }): Promise<{ reply: string }> {
    return postAi('/api/ai/chat', {
      message: params.message,
      history: params.history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
      voiceLanguage: params.voiceLanguage,
      weeklyReviewContext: params.weeklyReviewContext,
      ...serializeWorkspacePayload(params),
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
  }): Promise<{ recommendations: AiRecommendation[] }> {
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
  }): Promise<{ recommendation: AiRecommendation; assistantNote: string }> {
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
  }): Promise<{ review: WeeklyReviewReport }> {
    return postAi('/api/ai/weekly-review', serializeWorkspacePayload(params));
  },
};
