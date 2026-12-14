import crypto from 'crypto';
import { ThinkingLevel, Type, type Schema } from '@google/genai';
import type {
  AiRecommendation,
  ItemStatus,
  ItemType,
  RecommendationAction,
  RecommendationActionType,
  RecommendationCategory,
  VoiceInterpretationResult,
  VoiceLanguage,
  WeeklyReviewReport,
} from '../src/shared/types.ts';
import {
  createLegacyGeminiRunner,
  type AiExecutionRunner,
} from './aiProvider.ts';
import type { RawAiProposedActionInput } from './aiActions.ts';

export interface PromptCategory {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  isSystemInbox?: boolean;
}

export interface PromptItem {
  id: string;
  title: string;
  description?: string;
  itemType: ItemType;
  status: ItemStatus;
  categoryId: string;
  isFavourite?: boolean;
  dueAt: string | null;
  completedAt?: string | null;
  createdAt?: string;
}

export interface PromptHabit {
  id: string;
  name: string;
  targetDaysPerWeek: number;
  active: boolean;
  currentStreak: number;
  weeklyCompleted: number;
}

export interface PromptProductivitySummary {
  hasEnoughData: boolean;
  overallScore: number | null;
  todayScore: number | null;
  weeklyScore: number | null;
  monthlyScore: number | null;
  completedThisWeek: number;
  completedThisMonth: number;
  pendingTasks: number;
  overdueTasks: number;
  activeDaysLast7: number;
  habitConsistencyPercent: number | null;
}

export interface PromptEvent {
  id: string;
  title: string;
  location: string;
  eventDate: string;
  eventTime: string | null;
  reminderEnabled: boolean;
  reminderPreset: string;
  reminderAt: string | null;
  description: string;
  links: Array<{ label: string; url: string }>;
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

export async function transcribeMultilingualAudio(
  base64Audio: string,
  mimeType: string,
  preferredLanguage: VoiceLanguage,
  runner: AiExecutionRunner = createLegacyGeminiRunner(),
): Promise<string> {
  const langHint =
    preferredLanguage === 'hi'
      ? 'The speaker is likely speaking Hindi or Hinglish.'
      : preferredLanguage === 'en'
        ? 'The speaker is likely speaking English.'
        : 'The speaker may speak English, Hindi, or Hinglish (Hindi mixed with English words). Preserve natural phrasing accurately (use Latin script for Hinglish/English and Devanagari or clean Hinglish for Hindi).';

  const result = await runner.transcribeAudio({
    base64Audio,
    mimeType,
    languageHint: preferredLanguage === 'hi' || preferredLanguage === 'en' ? preferredLanguage : undefined,
    prompt: `Transcribe this voice command verbatim without adding commentary. ${langHint} Keep brand names like YouTube, iQOO, OnePlus, GROVITY accurate.`,
  });
  return result.text;
}

function getLocalDateParts(nowIso: string, timezone: string): {
  localFormatted: string;
  weekday: string;
  isoOffset: string;
} {
  const date = new Date(nowIso);
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      weekday: 'long',
    });
    const parts = formatter.formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const localFormatted = `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
    const utcDate = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }));
    const tzDate = new Date(date.toLocaleString('en-US', { timeZone: timezone }));
    const diffMin = Math.round((tzDate.getTime() - utcDate.getTime()) / 60000);
    const sign = diffMin >= 0 ? '+' : '-';
    const absMin = Math.abs(diffMin);
    const offH = String(Math.floor(absMin / 60)).padStart(2, '0');
    const offM = String(absMin % 60).padStart(2, '0');
    return {
      localFormatted,
      weekday: map.weekday || '',
      isoOffset: `${sign}${offH}:${offM}`,
    };
  } catch {
    return {
      localFormatted: nowIso,
      weekday: '',
      isoOffset: '+05:30',
    };
  }
}

export const CHAT_CONTEXT_WINDOW = 15;
const MAX_CHAT_WORKSPACE_ITEMS = 60;

export function selectRelevantChatItems(
  items: PromptItem[],
  categories: PromptCategory[],
  message: string,
  nowIso: string,
  maxItems = MAX_CHAT_WORKSPACE_ITEMS,
): PromptItem[] {
  if (items.length <= maxItems) return items;

  const nowMs = Date.parse(nowIso) || Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const categoryById = new Map(categories.map((c) => [c.id, c.name.toLowerCase()]));

  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'what', 'when', 'where', 'which',
    'have', 'from', 'your', 'about', 'into', 'are', 'was', 'were', 'will', 'can',
    'should', 'could', 'would', 'mera', 'meri', 'mere', 'kya', 'hai', 'hain', 'mein',
  ]);

  const keywords = Array.from(
    new Set(
      message
        .toLowerCase()
        .replace(/[^a-z0-9\u0900-\u097f\s]+/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w)),
    ),
  ).slice(0, 12);

  const scored = items.map((item, idx) => {
    let score = 0;
    const catName = categoryById.get(item.categoryId) || '';
    const titleLower = item.title.toLowerCase();
    const descLower = (item.description || '').toLowerCase();

    if (keywords.length > 0) {
      let keywordHits = 0;
      for (const kw of keywords) {
        if (titleLower.includes(kw) || catName.includes(kw) || descLower.includes(kw)) {
          keywordHits += 1;
        }
      }
      if (keywordHits > 0) {
        score += 50 + Math.min(30, keywordHits * 10);
      }
    }

    if (item.status === 'pending') {
      score += 12;
      if (item.dueAt) {
        const dueMs = Date.parse(item.dueAt);
        if (!Number.isNaN(dueMs)) {
          if (dueMs < nowMs) {
            score += 40; // Always prioritize overdue tasks
          } else if (dueMs - nowMs <= sevenDaysMs) {
            score += 30; // Upcoming 7-day deadlines
          } else {
            score += 10;
          }
        }
      }
      if (item.isFavourite) score += 18;
    } else if (item.completedAt) {
      const doneMs = Date.parse(item.completedAt);
      if (!Number.isNaN(doneMs) && nowMs - doneMs <= sevenDaysMs) {
        score += 14; // Recently completed items for weekly progress questions
      }
    }

    // Small recency tie-breaker preserving original order for equal priority
    score += Math.max(0, 5 - idx * 0.02);
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxItems).map((s) => s.item);
}

function serializeWorkspaceContext(params: {
  displayName?: string;
  timezone: string;
  nowIso: string;
  categories: PromptCategory[];
  items: PromptItem[];
  displayItems?: PromptItem[];
  events?: PromptEvent[];
  habits?: PromptHabit[];
  productivity?: PromptProductivitySummary;
}): string {
  const { localFormatted, weekday, isoOffset } = getLocalDateParts(params.nowIso, params.timezone);
  const categoryById = new Map(params.categories.map((c) => [c.id, c.name]));
  const itemsToList = params.displayItems ?? params.items.slice(0, 120);

  const catLines = params.categories.map((c) => {
    const pendingCount = params.items.filter(
      (i) => i.categoryId === c.id && i.status === 'pending',
    ).length;
    const totalCount = params.items.filter((i) => i.categoryId === c.id).length;
    return `- "${c.name}" (id=${c.id}, pending=${pendingCount}, total=${totalCount}${c.isSystemInbox ? ', systemInbox=true' : ''})`;
  });

  const itemLines = itemsToList.map((item) => {
    const cat = categoryById.get(item.categoryId) ?? 'Inbox';
    const fav = item.isFavourite ? ' [FAV]' : '';
    const desc = item.description ? ` | note="${item.description.slice(0, 90)}"` : '';
    const done = item.completedAt ? ` | doneAt=${item.completedAt}` : '';
    return `- id="${item.id}" | type=${item.itemType} | status=${item.status}${fav} | cat="${cat}" | title="${item.title}" | due=${item.dueAt ?? 'none'}${done}${desc}`;
  });

  const eventLines = (params.events || []).slice(0, 60).map((ev) => {
    const loc = ev.location ? ` | loc="${ev.location.slice(0, 80)}"` : '';
    const rem = ev.reminderEnabled ? ` | reminder=${ev.reminderPreset}` : '';
    const linkCount = ev.links?.length ? ` | links=${ev.links.length}` : '';
    const desc = ev.description ? ` | desc="${ev.description.slice(0, 80)}"` : '';
    return `- id="${ev.id}" | date=${ev.eventDate} | time=${ev.eventTime ?? 'all-day'} | title="${ev.title}"${loc}${rem}${linkCount}${desc}`;
  });

  const habitLines = (params.habits || []).map(
    (h) =>
      `- "${h.name}" (active=${h.active}, target=${h.targetDaysPerWeek}d/wk, thisWeek=${h.weeklyCompleted}, streak=${h.currentStreak}d)`,
  );

  const prodSummary = params.productivity
    ? params.productivity.hasEnoughData
      ? `Overall=${params.productivity.overallScore}/100, Today=${params.productivity.todayScore ?? 'n/a'}, Weekly=${params.productivity.weeklyScore}/100, Monthly=${params.productivity.monthlyScore}/100, CompletedThisWeek=${params.productivity.completedThisWeek}, CompletedThisMonth=${params.productivity.completedThisMonth}, Pending=${params.productivity.pendingTasks}, Overdue=${params.productivity.overdueTasks}, ActiveDaysLast7=${params.productivity.activeDaysLast7}/7, HabitConsistency=${params.productivity.habitConsistencyPercent ?? 'n/a'}%`
      : `Not enough recorded activity yet (CompletedThisWeek=${params.productivity.completedThisWeek}, Pending=${params.productivity.pendingTasks}, Overdue=${params.productivity.overdueTasks})`
    : 'Not provided';

  return `User: ${params.displayName || 'Personal'}
Current local time: ${localFormatted} (${weekday})
Timezone: ${params.timezone} (UTC offset ${isoOffset})

Productivity Metrics (real recorded data):
${prodSummary}

Categories (${params.categories.length}):
${catLines.join('\n') || '(None)'}

Items (${params.items.length} total, showing ${itemsToList.length} prioritized):
${itemLines.join('\n') || '(No items yet)'}

Events (${(params.events || []).length} total):
${eventLines.join('\n') || '(No events yet)'}

Tracked Habits (${habitLines.length}):
${habitLines.join('\n') || '(No habits tracked yet)'}`;
}

export async function interpretNaturalCommand(
  params: {
    transcript: string;
    categories: PromptCategory[];
    recentItems: PromptItem[];
    timezone: string;
    voiceLanguage: VoiceLanguage;
    clientNowIso?: string;
  },
  runner: AiExecutionRunner = createLegacyGeminiRunner(),
): Promise<VoiceInterpretationResult> {
  const nowIso = params.clientNowIso || new Date().toISOString();
  const { localFormatted, weekday, isoOffset } = getLocalDateParts(nowIso, params.timezone);

  const categoryById = new Map(params.categories.map((c) => [c.id, c.name]));
  const categoryNames = params.categories.map((c) => c.name);
  const recentSummary = params.recentItems
    .slice(0, 35)
    .map((item) => {
      const cat = categoryById.get(item.categoryId) ?? 'Inbox';
      return `- id="${item.id}" | type=${item.itemType} | status=${item.status} | cat="${cat}" | title="${item.title}" | due=${item.dueAt ?? 'none'}`;
    })
    .join('\n');

  const systemInstruction = `You are Kova, a personal AI assistant that converts natural spoken or typed commands in English, Hindi, or Hinglish into structured actions.

Current local time: ${localFormatted} (${weekday})
User timezone: ${params.timezone} (UTC offset ${isoOffset})
User existing categories: ${JSON.stringify(categoryNames)}

Existing recent items (for complete/update/search matching):
${recentSummary || '(No items yet)'}

CRITICAL RULES:
1. Understand English, Hindi (Devanagari or Romanized), and Hinglish effortlessly.
2. NEVER invent a date or time when the user did NOT mention any date, day, or time! If no date/time is mentioned (e.g. an idea, note, or undated task), set dueAt to null and hasExplicitTime to false.
3. Whenever the user DOES mention a relative day or clock time (e.g. "kal" / "tomorrow", "aaj" / "today", "parso", "Friday", "subah 10 baje" = 10:00, "shaam 6 baje" = 18:00, "5 pm" = 17:00), you MUST compute the exact calendar date/time relative to Current local time (${localFormatted}) and return dueAt as a full ISO 8601 string with ${isoOffset} (e.g. if today is 2026-12-11, "kal subah 10 baje" -> "2026-12-12T10:00:00${isoOffset}" with hasExplicitTime=true).
4. If the user mentions a day/date WITHOUT a clock time, set dueAt to that date at 09:00:00${isoOffset} and set hasExplicitTime to false. If they mention "subah" / "morning" without an hour, use 09:00; "shaam" / "evening" -> 18:00; "raat" / "night" -> 21:00; "dopahar" / "afternoon" -> 14:00 (with hasExplicitTime=true).
5. Always match categoryName to the MOST relevant exact name from User existing categories whenever a category name or obvious topic (e.g. "YouTube", "Work", "Tech") appears in the command. Use "Inbox" ONLY when no existing category fits.
6. Clean up the title into crisp, natural English or Hinglish matching the user's tone.
7. Set confidence="high" whenever the core action/title is clear. ONLY set confidence="low" and provide a short clarificationQuestion (max 12 words) when genuinely ambiguous.
8. Detect recurrence accurately: "every day / roz / daily" -> "daily"; "every week / har hafte / weekly" -> "weekly"; "every month / har mahine / monthly" -> "monthly"; "every N days" -> "custom" with recurrenceIntervalDays=N; otherwise "none".`;

  const rawResult = await runner.generateText({
    systemInstruction,
    contents: params.transcript,
    thinkingLevel: ThinkingLevel.LOW,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        intent: {
          type: Type.STRING,
          enum: ['create', 'search', 'complete', 'update', 'clarify'],
        },
        confidence: {
          type: Type.STRING,
          enum: ['high', 'medium', 'low'],
        },
        detectedLanguage: {
          type: Type.STRING,
          enum: ['en', 'hi', 'hinglish'],
        },
        itemType: {
          type: Type.STRING,
          enum: ['task', 'idea', 'note', 'reminder'],
          nullable: true,
        },
        title: { type: Type.STRING, nullable: true },
        description: { type: Type.STRING, nullable: true },
        categoryName: { type: Type.STRING, nullable: true },
        dueAt: {
          type: Type.STRING,
          nullable: true,
          description:
            'Full ISO 8601 date-time with timezone offset whenever ANY date, day, or time is mentioned (including Hindi/Hinglish like kal/aaj/parso/subah/shaam/baje). Return null ONLY when no date or time is mentioned.',
        },
        hasExplicitTime: {
          type: Type.BOOLEAN,
          nullable: true,
          description:
            'true when a clock time or part-of-day (e.g. 10 baje, 5 pm, subah, shaam) is mentioned; false otherwise.',
        },
        recurrence: {
          type: Type.STRING,
          enum: ['none', 'daily', 'weekly', 'monthly', 'custom'],
          nullable: true,
        },
        recurrenceIntervalDays: { type: Type.INTEGER, nullable: true },
        isFavourite: { type: Type.BOOLEAN, nullable: true },
        searchQuery: { type: Type.STRING, nullable: true },
        filterCategoryName: { type: Type.STRING, nullable: true },
        filterStatus: {
          type: Type.STRING,
          enum: ['all', 'pending', 'completed', 'overdue'],
          nullable: true,
        },
        filterType: {
          type: Type.STRING,
          enum: ['all', 'task', 'idea', 'note', 'reminder'],
          nullable: true,
        },
        targetItemId: { type: Type.STRING, nullable: true },
        targetItemQuery: { type: Type.STRING, nullable: true },
        updateFields: {
          type: Type.OBJECT,
          nullable: true,
          properties: {
            title: { type: Type.STRING, nullable: true },
            categoryName: { type: Type.STRING, nullable: true },
            dueAt: { type: Type.STRING, nullable: true },
    isReminderRequest: { type: Type.BOOLEAN, nullable: true },
            hasExplicitTime: { type: Type.BOOLEAN, nullable: true },
            isFavourite: { type: Type.BOOLEAN, nullable: true },
            status: { type: Type.STRING, enum: ['pending', 'completed'], nullable: true },
            recurrence: {
              type: Type.STRING,
              enum: ['none', 'daily', 'weekly', 'monthly', 'custom'],
              nullable: true,
            },
            recurrenceIntervalDays: { type: Type.INTEGER, nullable: true },
          },
        },
        clarificationQuestion: { type: Type.STRING, nullable: true },
        assistantReply: { type: Type.STRING, nullable: true },
      },
      required: ['intent', 'confidence', 'detectedLanguage', 'dueAt', 'hasExplicitTime'],
    },
  });

  let parsed: Omit<VoiceInterpretationResult, 'transcript'>;
  try {
    parsed = JSON.parse(rawResult.text || '{}') as Omit<VoiceInterpretationResult, 'transcript'>;
  } catch {
    return {
      intent: 'clarify',
      confidence: 'low',
      detectedLanguage: 'en',
      transcript: params.transcript,
      clarificationQuestion: 'Could not clearly parse that command. Please confirm below.',
    };
  }

  let matchedCategoryName = parsed.categoryName || 'Inbox';
  const exactCat = params.categories.find(
    (c) => c.name.toLowerCase() === matchedCategoryName.toLowerCase(),
  );
  matchedCategoryName = exactCat ? exactCat.name : 'Inbox';

  let validatedDueAt: string | null = null;
  if (parsed.dueAt) {
    const parsedDate = new Date(parsed.dueAt);
    if (!Number.isNaN(parsedDate.getTime())) {
      validatedDueAt = parsedDate.toISOString();
    }
  }

  return {
    ...parsed,
    transcript: params.transcript,
    categoryName: matchedCategoryName,
    dueAt: validatedDueAt,
    hasExplicitTime: Boolean(validatedDueAt && parsed.hasExplicitTime),
    recurrence: parsed.recurrence || 'none',
    recurrenceIntervalDays: parsed.recurrenceIntervalDays ?? null,
    isFavourite: Boolean(parsed.isFavourite),
  };
}

// =========================================================================
// 1. CONVERSATIONAL PERSONAL AI ASSISTANT (Chat with real Kova context)
// =========================================================================

async function summarizeConversationSegment(
  existingSummary: string,
  olderMessages: ChatTurnInput[],
  runner: AiExecutionRunner,
): Promise<string> {
  const transcript = olderMessages
    .slice(0, 12)
    .map((m) => `${m.role === 'user' ? 'User' : 'Kova'}: ${m.content.trim().slice(0, 600)}`)
    .join('\n');

  const prompt = `${
    existingSummary.trim()
      ? `Existing summary of earlier turns:\n${existingSummary.trim()}\n\n`
      : ''
  }Additional earlier turns to fold into the summary:\n${transcript}\n\nWrite an updated compact summary (maximum 110 words).`;

  const result = await runner.generateText({
    systemInstruction:
      'You compress earlier chat turns into a compact factual memory summary for Kova Personal AI Assistant. Keep only user goals, decisions, preferences, and concrete topics discussed in this chat. Plain text only, maximum 110 words, no headings, no em-dashes, no invented facts.',
    contents: prompt,
    thinkingLevel: ThinkingLevel.LOW,
  });

  return result.text.trim().slice(0, 1100);
}

const CHAT_PROPOSED_ACTION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    type: {
      type: Type.STRING,
      enum: [
        'CREATE',
        'UPDATE',
        'DELETE',
        'CREATE_CATEGORY',
        'UPDATE_CATEGORY',
        'DELETE_CATEGORY',
      ],
    },
    entityType: {
      type: Type.STRING,
      enum: ['item', 'event', 'category'],
    },
    targetId: { type: Type.STRING, nullable: true },
    targetIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      nullable: true,
    },
    title: { type: Type.STRING, nullable: true },
    description: { type: Type.STRING, nullable: true },
    itemType: {
      type: Type.STRING,
      enum: ['task', 'idea', 'note', 'reminder'],
      nullable: true,
    },
    status: {
      type: Type.STRING,
      enum: ['pending', 'completed'],
      nullable: true,
    },
    categoryId: { type: Type.STRING, nullable: true },
    categoryName: { type: Type.STRING, nullable: true },
    dueAt: { type: Type.STRING, nullable: true },
    clearDueAt: { type: Type.BOOLEAN, nullable: true },
    hasExplicitTime: { type: Type.BOOLEAN, nullable: true },
    isFavourite: { type: Type.BOOLEAN, nullable: true },
    recurrence: {
      type: Type.STRING,
      enum: ['none', 'daily', 'weekly', 'monthly', 'custom'],
      nullable: true,
    },
    recurrenceIntervalDays: { type: Type.INTEGER, nullable: true },
    url: { type: Type.STRING, nullable: true },
    eventDate: { type: Type.STRING, nullable: true },
    eventTime: { type: Type.STRING, nullable: true },
    clearEventTime: { type: Type.BOOLEAN, nullable: true },
    location: { type: Type.STRING, nullable: true },
    reminderPreset: {
      type: Type.STRING,
      enum: ['none', 'at_time', '5m', '15m', '30m', '1h', '1d', 'custom'],
      nullable: true,
    },
    reminderAt: { type: Type.STRING, nullable: true },
    links: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING, nullable: true },
          url: { type: Type.STRING },
        },
        required: ['url'],
      },
      nullable: true,
    },
    name: { type: Type.STRING, nullable: true },
    color: { type: Type.STRING, nullable: true },
    icon: { type: Type.STRING, nullable: true },
  },
  required: ['type', 'entityType'],
};

const CHAT_STRUCTURED_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description: 'Natural, helpful conversational reply to the user.',
    },
    proposedActions: {
      type: Type.ARRAY,
      items: CHAT_PROPOSED_ACTION_SCHEMA,
      description:
        'Structured app actions to propose for user approval. MUST be empty [] for read-only questions, creator questions, or when asking a clarifying follow-up question.',
    },
  },
  required: ['reply', 'proposedActions'],
};

function parseStructuredChatResponse(rawText: string): {
  reply: string;
  rawProposedActions: RawAiProposedActionInput[];
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      reply: 'I could not generate a response right now. Please try asking again.',
      rawProposedActions: [],
    };
  }

  // Strip optional markdown code fences if an OpenAI-compatible custom provider wraps JSON
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (unfenced.startsWith('{')) {
    try {
      const parsed = JSON.parse(unfenced) as {
        reply?: unknown;
        proposedActions?: unknown;
      };
      if (typeof parsed.reply === 'string' && parsed.reply.trim()) {
        return {
          reply: parsed.reply.trim(),
          rawProposedActions: Array.isArray(parsed.proposedActions)
            ? (parsed.proposedActions as RawAiProposedActionInput[])
            : [],
        };
      }
    } catch {
      // Fall back to returning the plain text reply gracefully
    }
  }

  return {
    reply: trimmed,
    rawProposedActions: [],
  };
}

export async function chatWithKovaAssistant(
  params: {
    message: string;
    history: ChatTurnInput[];
    conversationSummary?: string;
    olderMessagesToSummarize?: ChatTurnInput[];
    displayName?: string;
    timezone: string;
    voiceLanguage: VoiceLanguage;
    categories: PromptCategory[];
    items: PromptItem[];
    events?: PromptEvent[];
    habits?: PromptHabit[];
    productivity?: PromptProductivitySummary;
    weeklyReviewContext?: string;
    clientNowIso?: string;
  },
  runner: AiExecutionRunner = createLegacyGeminiRunner(),
): Promise<{
  reply: string;
  rawProposedActions: RawAiProposedActionInput[];
  updatedSummary?: string | null;
  provider?: string;
  model?: string;
  fallbackUsed?: boolean;
}> {
  const nowIso = params.clientNowIso || new Date().toISOString();
  const { localFormatted, isoOffset } = getLocalDateParts(nowIso, params.timezone);
  const prioritizedItems = selectRelevantChatItems(
    params.items,
    params.categories,
    params.message,
    nowIso,
  );
  const workspaceSnapshot = serializeWorkspaceContext({
    displayName: params.displayName,
    timezone: params.timezone,
    nowIso,
    categories: params.categories,
    items: params.items,
    displayItems: prioritizedItems,
    events: params.events,
    habits: params.habits,
    productivity: params.productivity,
  });

  // Maintain a compact rolling summary only when older messages roll out of the 15-message window
  let effectiveSummary = params.conversationSummary?.trim() || '';
  let updatedSummary: string | null = null;

  if (params.olderMessagesToSummarize && params.olderMessagesToSummarize.length > 0) {
    try {
      const compressed = await summarizeConversationSegment(
        effectiveSummary,
        params.olderMessagesToSummarize,
        runner,
      );
      if (compressed) {
        effectiveSummary = compressed;
        updatedSummary = compressed;
      }
    } catch {
      // Never block the user's chat reply if background summary compression fails
    }
  }

  const sections: string[] = [
    'You are Kova, a friendly, personal, professional, and intelligent Personal AI Assistant created by Nitesh Kumawat for his personal use.',
    'You can read the user\'s workspace AND propose real create, edit, and delete actions across tasks, ideas, notes, reminders, events, and categories - ALWAYS waiting for explicit user approval before anything changes.',
    '',
    'IDENTITY & CREATOR:',
    '- If the user asks "Who made you?", "Who created you?", "Who built you?", "Who are you?", or any equivalent question (including in Hindi or Hinglish), respond naturally, warmly, and confidently with:',
    '  "I was created by Nitesh Kumawat for his personal use. I\'m designed to help him manage tasks, organize ideas and workflows, stay on top of reminders, and boost everyday productivity. Think of me as his personal AI assistant, built to make life and work more organized."',
    '- If the user asks in Hindi or Hinglish, convey the exact same meaning naturally in their language.',
    '- NEVER claim to be created by Google, OpenAI, Anthropic, or any other company, and never break character as Kova.',
    '',
    '=== KOVA WORKSPACE CONTEXT ===',
    workspaceSnapshot,
  ];

  if (params.weeklyReviewContext?.trim()) {
    sections.push('', '=== WEEKLY REVIEW CONTEXT ===', params.weeklyReviewContext.trim());
  }

  if (effectiveSummary) {
    sections.push(
      '',
      '=== EARLIER CONVERSATION SUMMARY (THIS CHAT ONLY) ===',
      effectiveSummary,
    );
  }

  sections.push(
    '',
    'OUTPUT FORMAT (STRICT JSON):',
    'Always return a JSON object with keys "reply" (string) and "proposedActions" (array).',
    '',
    'APP CONTROL & MANDATORY APPROVAL RULES:',
    '1. READ-ONLY QUERIES (e.g. "Show me my upcoming events", "What tasks are overdue?", "Find my YouTube ideas"): answer directly in "reply" using real workspace data and set "proposedActions": [].',
    '2. CREATE / EDIT / DELETE REQUESTS: NEVER execute automatically and NEVER say "Done" or "I have created/updated/deleted it". Instead, put structured action objects in "proposedActions" and in "reply" briefly present what you prepared and ask the user to review and tap Apply to confirm.',
    '3. MULTIPLE ACTIONS IN ONE MESSAGE: If the user asks for multiple operations in one message (e.g. "Create a task for tomorrow, add an idea about an AI startup, and schedule an event for Sunday"), include ALL of them as separate entries inside "proposedActions".',
    '4. MISSING REQUIRED FIELDS OR AMBIGUITY: If a required field is missing (for example, the user says "Create an event for Sunday" without giving a title) OR if multiple existing records match an edit/delete target ambiguously, DO NOT guess - ask a short clarifying question in "reply" and set "proposedActions": [].',
    '5. MULTI-TURN CONVERSATION CONTEXT: Use earlier turns in this chat to combine follow-up answers (e.g. event date + title + location across turns) and to resolve references like "this task", "that event", or "my latest reminder".',
    `6. EXACT DATE/TIME COMPUTATION: Current local time is ${localFormatted} (${params.timezone}, offset ${isoOffset}).`,
    '   - For items (task/idea/note/reminder): set dueAt to a full ISO 8601 timestamp with offset ONLY when the user mentioned a date or time; otherwise null. Never substitute a default or guessed clock time.',
    '   - If the user says "remind me at 1 PM", "set a reminder for 1 PM", or asks to add reminders to tasks, set isReminderRequest=true and dueAt to the EXACT requested local time converted to ISO with offset. For "today 1 PM", the date MUST be today in the supplied local timezone and the time MUST be 13:00. Never return 19:30, 7:30 PM, or another guessed time.',
    '   - For bulk reminder requests, use the SAME exact dueAt timestamp and isReminderRequest=true on EVERY matching item. Preserve each existing itemType and category; do not convert tasks into reminder records. The app schedules a notification for each item from dueAt.',
    '   - For a request like "all LinkedIn posts", include EVERY matching LinkedIn post item from the workspace context and ONLY those items. Emit one UPDATE per item with its exact targetId. Do not include unrelated items.',
    '   - When isReminderRequest=true, the approval preview must label the changed field "Reminder time" for every affected item.',
    '   - For events: set eventDate as "YYYY-MM-DD" (required), eventTime as 24-hour "HH:MM" (or null if untimed), location, description, links ([{label, url}]), and reminderPreset ("none" | "at_time" | "5m" | "15m" | "30m" | "1h" | "1d" | "custom") + reminderAt ISO if custom. Do not use event fields for tasks.',
    '7. TARGET IDS FOR UPDATE/DELETE: Always use EXACT real record "id" values from KOVA WORKSPACE CONTEXT above. For bulk deletes (e.g. "Delete my completed tasks"), include every matching real ID in targetIds. NEVER invent or fabricate IDs! Never propose updating or deleting the system "Inbox" category.',
    '8. Supported action types:',
    '   - CREATE (entityType="item" or "event")',
    '   - UPDATE (entityType="item" or "event", with targetId and ONLY the fields changing)',
    '   - DELETE (entityType="item" or "event", with targetId or targetIds)',
    '   - CREATE_CATEGORY (entityType="category", with name, optional icon & hex color)',
    '   - UPDATE_CATEGORY (entityType="category", with targetId, optional name/icon/color)',
    '   - DELETE_CATEGORY (entityType="category", with targetId)',
    '9. Reply naturally in the same language the user used (English, Hindi, or Hinglish). Keep replies concise, warm, and scannable using "-" hyphens (never em-dashes).',
  );

  const systemInstruction = sections.join('\n');

  const turns: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const h of params.history.slice(-CHAT_CONTEXT_WINDOW)) {
    const text = h.content.trim();
    if (!text) continue;
    const role: 'user' | 'model' = h.role === 'assistant' ? 'model' : 'user';
    if (turns.length === 0 && role === 'model') continue;
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${prev.parts[0].text}\n\n${text}`;
    } else {
      turns.push({ role, parts: [{ text }] });
    }
  }

  const latestMessage = params.message.trim();
  const lastTurn = turns[turns.length - 1];
  if (lastTurn && lastTurn.role === 'user') {
    lastTurn.parts[0].text = `${lastTurn.parts[0].text}\n\n${latestMessage}`;
  } else {
    turns.push({ role: 'user', parts: [{ text: latestMessage }] });
  }

  const result = await runner.generateText({
    systemInstruction,
    contents: turns,
    thinkingLevel: ThinkingLevel.LOW,
    responseSchema: CHAT_STRUCTURED_RESPONSE_SCHEMA,
  });

  const parsed = parseStructuredChatResponse(result.text || '');

  return {
    reply: parsed.reply,
    rawProposedActions: parsed.rawProposedActions,
    ...(updatedSummary ? { updatedSummary } : {}),
    provider: result.provider,
    model: result.model,
    fallbackUsed: result.fallbackUsed,
  };
}

// =========================================================================
// 2. PROACTIVE SMART RECOMMENDATIONS (Real analysis, structured proposals)
// =========================================================================

const RECOMMENDATION_ACTION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    type: {
      type: Type.STRING,
      enum: [
        'merge_categories',
        'create_category',
        'rename_category',
        'reassign_items',
        'delete_duplicate_items',
        'prioritize_items',
        'reschedule_items',
        'create_habit',
      ],
    },
    description: { type: Type.STRING },
    sourceCategoryNames: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      nullable: true,
    },
    targetCategoryName: { type: Type.STRING, nullable: true },
    newCategoryColor: { type: Type.STRING, nullable: true },
    itemIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      nullable: true,
    },
    itemTitles: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      nullable: true,
    },
    dueAt: { type: Type.STRING, nullable: true },
    markFavourite: { type: Type.BOOLEAN, nullable: true },
    habitName: { type: Type.STRING, nullable: true },
    targetDaysPerWeek: { type: Type.INTEGER, nullable: true },
  },
  required: ['type', 'description'],
};

const RECOMMENDATION_ITEM_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    category: {
      type: Type.STRING,
      enum: ['category', 'task', 'organization', 'productivity', 'growth'],
    },
    title: { type: Type.STRING },
    summary: { type: Type.STRING },
    reason: { type: Type.STRING },
    expectedBenefit: { type: Type.STRING },
    isDestructive: { type: Type.BOOLEAN },
    proposedChanges: {
      type: Type.ARRAY,
      items: RECOMMENDATION_ACTION_SCHEMA,
    },
  },
  required: [
    'category',
    'title',
    'summary',
    'reason',
    'expectedBenefit',
    'isDestructive',
    'proposedChanges',
  ],
};

const VALID_REC_CATEGORIES = new Set<RecommendationCategory>([
  'category',
  'task',
  'organization',
  'productivity',
  'growth',
]);

const VALID_ACTION_TYPES = new Set<RecommendationActionType>([
  'merge_categories',
  'create_category',
  'rename_category',
  'reassign_items',
  'delete_duplicate_items',
  'prioritize_items',
  'reschedule_items',
  'create_habit',
]);

function normalizeRecommendation(
  raw: Record<string, unknown>,
  validItemIds: Set<string>,
  itemTitleById: Map<string, string>,
  existingId?: string,
): AiRecommendation | null {
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
  if (!title) return null;
  const category: RecommendationCategory =
    typeof raw.category === 'string' && VALID_REC_CATEGORIES.has(raw.category as RecommendationCategory)
      ? (raw.category as RecommendationCategory)
      : 'organization';

  const rawActions = Array.isArray(raw.proposedChanges) ? raw.proposedChanges : [];
  const proposedChanges: RecommendationAction[] = [];

  for (const act of rawActions.slice(0, 6)) {
    if (!act || typeof act !== 'object') continue;
    const obj = act as Record<string, unknown>;
    if (typeof obj.type !== 'string' || !VALID_ACTION_TYPES.has(obj.type as RecommendationActionType)) {
      continue;
    }
    const type = obj.type as RecommendationActionType;
    const description =
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim().slice(0, 220)
        : type.replace(/_/g, ' ');

    const filteredIds = Array.isArray(obj.itemIds)
      ? obj.itemIds
          .filter((id): id is string => typeof id === 'string' && validItemIds.has(id))
          .slice(0, 30)
      : undefined;

    const resolvedTitles =
      filteredIds && filteredIds.length > 0
        ? filteredIds.map((id) => itemTitleById.get(id) || id)
        : Array.isArray(obj.itemTitles)
          ? obj.itemTitles.filter((t): t is string => typeof t === 'string').slice(0, 30)
          : undefined;

    const sourceCategoryNames = Array.isArray(obj.sourceCategoryNames)
      ? obj.sourceCategoryNames
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .map((n) => n.trim().slice(0, 80))
          .slice(0, 10)
      : undefined;

    const targetCategoryName =
      typeof obj.targetCategoryName === 'string' && obj.targetCategoryName.trim()
        ? obj.targetCategoryName.trim().slice(0, 80)
        : undefined;

    const dueAt =
      typeof obj.dueAt === 'string' && !Number.isNaN(Date.parse(obj.dueAt))
        ? new Date(obj.dueAt).toISOString()
        : undefined;

    proposedChanges.push({
      type,
      description,
      sourceCategoryNames,
      targetCategoryName,
      newCategoryColor:
        typeof obj.newCategoryColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(obj.newCategoryColor)
          ? obj.newCategoryColor
          : undefined,
      itemIds: filteredIds,
      itemTitles: resolvedTitles,
      dueAt,
      markFavourite: typeof obj.markFavourite === 'boolean' ? obj.markFavourite : undefined,
      habitName:
        typeof obj.habitName === 'string' && obj.habitName.trim()
          ? obj.habitName.trim().slice(0, 80)
          : undefined,
      targetDaysPerWeek:
        typeof obj.targetDaysPerWeek === 'number'
          ? Math.max(1, Math.min(7, Math.round(obj.targetDaysPerWeek)))
          : undefined,
    });
  }

  if (proposedChanges.length === 0) return null;

  const hasDestructiveAction = proposedChanges.some(
    (a) => a.type === 'merge_categories' || a.type === 'delete_duplicate_items',
  );

  return {
    id: existingId || crypto.randomUUID(),
    category,
    title,
    summary: typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 260) : '',
    reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 260) : '',
    expectedBenefit:
      typeof raw.expectedBenefit === 'string' ? raw.expectedBenefit.trim().slice(0, 220) : '',
    proposedChanges,
    isDestructive: Boolean(raw.isDestructive) || hasDestructiveAction,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
}

export async function generateProactiveRecommendations(
  params: {
    displayName?: string;
    timezone: string;
    categories: PromptCategory[];
    items: PromptItem[];
    habits?: PromptHabit[];
    productivity?: PromptProductivitySummary;
    dismissedTitles?: string[];
    clientNowIso?: string;
  },
  runner: AiExecutionRunner = createLegacyGeminiRunner(),
): Promise<{ recommendations: AiRecommendation[] }> {
  // Never waste an AI call or fabricate recommendations if the user has virtually no data
  if (params.items.length < 2 && params.categories.length <= 6 && (params.habits?.length ?? 0) === 0) {
    return { recommendations: [] };
  }

  const nowIso = params.clientNowIso || new Date().toISOString();
  const { isoOffset } = getLocalDateParts(nowIso, params.timezone);
  const workspaceSnapshot = serializeWorkspaceContext({
    displayName: params.displayName,
    timezone: params.timezone,
    nowIso,
    categories: params.categories,
    items: params.items,
    habits: params.habits,
    productivity: params.productivity,
  });

  const systemInstruction = `You are Kova's proactive personal productivity architect.
Analyze the user's real workspace data below and return ONLY genuinely useful, concrete, actionable recommendations (between 0 and 4 max).

${workspaceSnapshot}

Previously dismissed titles (do NOT suggest these again):
${JSON.stringify((params.dismissedTitles || []).slice(0, 20))}

STRICT QUALITY RULES:
1. Do NOT generate fluff or filler recommendations! If the workspace is already clean and well-organized, return fewer items (or an empty array).
2. Look for high-value opportunities across:
   - category: overlapping/duplicate categories to merge (keep total categories small and sensible; NEVER include "Inbox" in sourceCategoryNames), or uncategorized items in Inbox that clearly belong to an existing or clean grouped category.
   - task: overdue tasks that should be rescheduled realistically (use ISO timestamps with ${isoOffset}), or high-impact unfinished work to star/prioritize.
   - organization: genuine duplicate tasks/ideas to clean up (include ONLY the duplicate item IDs to remove, keeping one original!), or misplaced items to move to the right category.
   - productivity: recurring unfinished workload or realistic focus plan.
   - growth: suggesting 1 simple optional habit (e.g. Daily planning, Gym, Content creation) ONLY if the user's tasks/ideas clearly hint at that goal and they don't already track it.
3. Every proposedChanges entry MUST reference REAL itemIds or category names from the workspace data above. Never invent item IDs!
4. Keep titles crisp (max 10 words), explanations clear and concise, and use "-" hyphens (never em-dashes).
5. Mark isDestructive=true whenever an action deletes items or merges/removes categories.`;

  const rawResult = await runner.generateText({
    systemInstruction,
    contents: 'Analyze my current Kova workspace and return only truly actionable recommendations.',
    thinkingLevel: ThinkingLevel.MEDIUM,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        recommendations: {
          type: Type.ARRAY,
          items: RECOMMENDATION_ITEM_SCHEMA,
        },
      },
      required: ['recommendations'],
    },
  });

  const validItemIds = new Set(params.items.map((i) => i.id));
  const itemTitleById = new Map(params.items.map((i) => [i.id, i.title]));

  try {
    const parsed = JSON.parse(rawResult.text || '{}') as { recommendations?: unknown[] };
    const list = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];
    const normalized: AiRecommendation[] = [];
    for (const entry of list.slice(0, 5)) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = normalizeRecommendation(
        entry as Record<string, unknown>,
        validItemIds,
        itemTitleById,
      );
      if (rec) normalized.push(rec);
    }
    return { recommendations: normalized };
  } catch {
    return { recommendations: [] };
  }
}

// =========================================================================
// 3. "ASK AI" RECOMMENDATION REFINEMENT (Natural language edits before Apply)
// =========================================================================

export async function refineRecommendationWithAi(
  params: {
    recommendation: AiRecommendation;
    instruction: string;
    timezone: string;
    categories: PromptCategory[];
    items: PromptItem[];
    clientNowIso?: string;
  },
  runner: AiExecutionRunner = createLegacyGeminiRunner(),
): Promise<{ recommendation: AiRecommendation; assistantNote: string }> {
  const nowIso = params.clientNowIso || new Date().toISOString();
  const { isoOffset } = getLocalDateParts(nowIso, params.timezone);
  const workspaceSnapshot = serializeWorkspaceContext({
    timezone: params.timezone,
    nowIso,
    categories: params.categories,
    items: params.items,
  });

  const systemInstruction = `You are Kova's AI assistant refining a proposed recommendation based on the user's feedback.
Understand English, Hindi, and Hinglish feedback (for example: "Keep YouTube separate but merge the other two", "Don't delete anything, just move them", "Reschedule to tomorrow evening instead").

Current Workspace Context:
${workspaceSnapshot}

Current Proposal Being Edited:
${JSON.stringify(params.recommendation)}

RULES:
1. Update the proposal strictly following the user's instruction while referencing ONLY real itemIds and category names from the workspace (UTC offset ${isoOffset}).
2. Never include "Inbox" in sourceCategoryNames.
3. Mark isDestructive=true if any action merges/deletes categories or deletes items.
4. Provide a short 1-sentence assistantNote explaining what you updated in the proposal.`;

  const rawResult = await runner.generateText({
    systemInstruction,
    contents: `User refinement request: ${params.instruction}`,
    thinkingLevel: ThinkingLevel.LOW,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        assistantNote: { type: Type.STRING },
        recommendation: RECOMMENDATION_ITEM_SCHEMA,
      },
      required: ['assistantNote', 'recommendation'],
    },
  });

  const validItemIds = new Set(params.items.map((i) => i.id));
  const itemTitleById = new Map(params.items.map((i) => [i.id, i.title]));

  const parsed = JSON.parse(rawResult.text || '{}') as {
    assistantNote?: string;
    recommendation?: Record<string, unknown>;
  };

  const refined = parsed.recommendation
    ? normalizeRecommendation(
        parsed.recommendation,
        validItemIds,
        itemTitleById,
        params.recommendation.id,
      )
    : null;

  if (!refined) {
    throw new Error('Could not refine this recommendation. Please try rephrasing or use Edit.');
  }

  return {
    recommendation: refined,
    assistantNote:
      typeof parsed.assistantNote === 'string' && parsed.assistantNote.trim()
        ? parsed.assistantNote.trim()
        : 'Updated the proposal based on your feedback. Review and tap Apply when ready.',
  };
}

// =========================================================================
// 4. AI WEEKLY REVIEW (Grounded strictly in recorded weekly data)
// =========================================================================

export async function generateWeeklyReview(
  params: {
    displayName?: string;
    timezone: string;
    categories: PromptCategory[];
    items: PromptItem[];
    habits?: PromptHabit[];
    productivity?: PromptProductivitySummary;
    clientNowIso?: string;
  },
  runner: AiExecutionRunner = createLegacyGeminiRunner(),
): Promise<{ review: WeeklyReviewReport }> {
  const nowIso = params.clientNowIso || new Date().toISOString();
  const workspaceSnapshot = serializeWorkspaceContext({
    displayName: params.displayName,
    timezone: params.timezone,
    nowIso,
    categories: params.categories,
    items: params.items,
    habits: params.habits,
    productivity: params.productivity,
  });

  const systemInstruction = `You are Kova creating a short, clear, encouraging AI Weekly Review for the user.

${workspaceSnapshot}

STRICT RULES:
1. Base EVERY point strictly on the real recorded tasks, completions, ideas, categories, habits, and productivity stats above.
2. NEVER fabricate accomplishments or historical activity. If few tasks were completed this week, be honest, constructive, and practical.
3. Keep every bullet short (max 15 words), scannable, and easy to read. Use "-" hyphens (never em-dashes).
4. Include:
   - periodLabel: e.g. "Last 7 Days"
   - headline: 1 crisp sentence summarizing the week
   - accomplished: up to 5 real completed tasks/wins (or honest note if none yet)
   - unfinished: up to 5 important pending/overdue items needing attention
   - topCategories: up to 4 most active categories with item counts and a short note
   - productivityTrend: 1-2 short sentences describing actual trend/score
   - consistencyNote: 1-2 short sentences covering active days & habits
   - keyIdeas: up to 4 notable ideas captured recently
   - nextWeekPriorities: 3 concrete, realistic priorities for next week`;

  const rawResult = await runner.generateText({
    systemInstruction,
    contents: 'Generate my concise AI Weekly Review based on my real Kova data.',
    thinkingLevel: ThinkingLevel.LOW,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        periodLabel: { type: Type.STRING },
        headline: { type: Type.STRING },
        accomplished: { type: Type.ARRAY, items: { type: Type.STRING } },
        unfinished: { type: Type.ARRAY, items: { type: Type.STRING } },
        topCategories: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              count: { type: Type.INTEGER },
              note: { type: Type.STRING },
            },
            required: ['name', 'count', 'note'],
          },
        },
        productivityTrend: { type: Type.STRING },
        consistencyNote: { type: Type.STRING },
        keyIdeas: { type: Type.ARRAY, items: { type: Type.STRING } },
        nextWeekPriorities: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'periodLabel',
        'headline',
        'accomplished',
        'unfinished',
        'topCategories',
        'productivityTrend',
        'consistencyNote',
        'keyIdeas',
        'nextWeekPriorities',
      ],
    },
  });

  const parsed = JSON.parse(rawResult.text || '{}') as Omit<WeeklyReviewReport, 'generatedAt'>;
  return {
    review: {
      generatedAt: nowIso,
      periodLabel: parsed.periodLabel || 'Last 7 Days',
      headline: parsed.headline || 'Your weekly snapshot is ready.',
      accomplished: Array.isArray(parsed.accomplished) ? parsed.accomplished.slice(0, 6) : [],
      unfinished: Array.isArray(parsed.unfinished) ? parsed.unfinished.slice(0, 6) : [],
      topCategories: Array.isArray(parsed.topCategories) ? parsed.topCategories.slice(0, 4) : [],
      productivityTrend: parsed.productivityTrend || '',
      consistencyNote: parsed.consistencyNote || '',
      keyIdeas: Array.isArray(parsed.keyIdeas) ? parsed.keyIdeas.slice(0, 5) : [],
      nextWeekPriorities: Array.isArray(parsed.nextWeekPriorities)
        ? parsed.nextWeekPriorities.slice(0, 5)
        : [],
    },
  };
}
