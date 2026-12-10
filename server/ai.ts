import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ItemStatus,
  ItemType,
  VoiceInterpretationResult,
  VoiceLanguage,
} from '../src/shared/types.ts';

export interface PromptCategory {
  id: string;
  name: string;
}

export interface PromptItem {
  id: string;
  title: string;
  itemType: ItemType;
  status: ItemStatus;
  categoryId: string;
  dueAt: string | null;
}

let cachedAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your API key in Settings > Secrets.',
    );
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

export async function transcribeMultilingualAudio(
  base64Audio: string,
  mimeType: string,
  preferredLanguage: VoiceLanguage,
): Promise<string> {
  const ai = getAiClient();
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const langHint =
    preferredLanguage === 'hi'
      ? 'The speaker is likely speaking Hindi or Hinglish.'
      : preferredLanguage === 'en'
        ? 'The speaker is likely speaking English.'
        : 'The speaker may speak English, Hindi, or Hinglish (Hindi mixed with English words). Preserve natural phrasing accurately (use Latin script for Hinglish/English and Devanagari or clean Hinglish for Hindi).';

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: cleanMime,
            data: base64Audio,
          },
        },
        {
          text: `Transcribe this voice command verbatim without adding commentary. ${langHint} Keep brand names like YouTube, iQOO, OnePlus, GROVITY accurate.`,
        },
      ],
    },
  });

  return (response.text ?? '').trim();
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
    // Calculate UTC offset for the target timezone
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

export async function interpretNaturalCommand(params: {
  transcript: string;
  categories: PromptCategory[];
  recentItems: PromptItem[];
  timezone: string;
  voiceLanguage: VoiceLanguage;
  clientNowIso?: string;
}): Promise<VoiceInterpretationResult> {
  const ai = getAiClient();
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
   Examples:
   - "Kal subah 10 baje mujhe iQOO team ko follow-up karna yaad dilana" -> intent="create", itemType="reminder", title="Follow up with iQOO team", categoryName="iQOO Community", dueAt=tomorrow 10:00 in ${isoOffset}, hasExplicitTime=true, confidence="high".
   - "Remind me tomorrow at 11 AM to upload my iQOO review video." -> intent="create", itemType="reminder", title="Upload iQOO review video", categoryName="YouTube" (or "iQOO Community" if clearly community; for video uploads YouTube fits best), dueAt=tomorrow 11:00 in ${isoOffset}, hasExplicitTime=true, confidence="high".
   - "Add an idea in YouTube category: Make a comparison video of iQOO and OnePlus." -> intent="create", itemType="idea", title="Make a comparison video of iQOO and OnePlus", categoryName="YouTube", dueAt=null, hasExplicitTime=false, confidence="high".
   - "Friday ko GROVITY website ka review karne ka reminder laga dena." -> intent="create", itemType="reminder", title="Review GROVITY website", categoryName="GROVITY", dueAt=upcoming Friday 09:00 in ${isoOffset} (or if time not stated, set dueAt to Friday date at 09:00 with hasExplicitTime=false), confidence="high".
   - "Show all pending tasks related to iQOO." -> intent="search", filterStatus="pending", filterCategoryName="iQOO Community", searchQuery="iQOO", confidence="high".
   - "Mark my YouTube script task as completed." -> intent="complete", targetItemId=<best matching id from recent items if clear>, targetItemQuery="YouTube script", confidence="high".
2. NEVER invent a date or time when the user did NOT mention any date, day, or time! If no date/time is mentioned (e.g. an idea, note, or undated task), set dueAt to null and hasExplicitTime to false.
3. If the user mentions a day/date (like "tomorrow", "kal", "Friday", "next Monday") WITHOUT a clock time, set dueAt to that date at 09:00:00${isoOffset} and set hasExplicitTime to false. If they mention "subah" / "morning" without hour, use 09:00; "shaam" / "evening" -> 18:00; "raat" / "night" -> 21:00; "dopahar" / "afternoon" -> 14:00 (with hasExplicitTime=true).
4. Always return dueAt as a full ISO 8601 string with the user's UTC offset (${isoOffset}), e.g. "2026-12-10T11:00:00+05:30".
5. Always match categoryName to ONE exact name from User existing categories. If unsure, use "Inbox" - NEVER block saving just because category is unclear.
6. Clean up the title into crisp, natural English or Hinglish matching the user's tone (remove filler words like "remind me tomorrow at 11 AM to", "yaad dilana", "laga dena").
7. Set confidence="high" whenever the core action/title is clear. ONLY set confidence="low" and provide a short clarificationQuestion (max 12 words) when an essential detail is genuinely ambiguous or incomprehensible (e.g. gibberish, or "remind me later" with zero task content).
8. Detect recurrence accurately: "every day / roz / daily" -> "daily"; "every week / har hafte / weekly" -> "weekly"; "every month / har mahine / monthly" -> "monthly"; "every N days" -> "custom" with recurrenceIntervalDays=N; otherwise "none".`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: params.transcript,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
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
          dueAt: { type: Type.STRING, nullable: true },
          hasExplicitTime: { type: Type.BOOLEAN, nullable: true },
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
        required: ['intent', 'confidence', 'detectedLanguage'],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  let parsed: Omit<VoiceInterpretationResult, 'transcript'>;
  try {
    parsed = JSON.parse(rawText) as Omit<VoiceInterpretationResult, 'transcript'>;
  } catch {
    return {
      intent: 'clarify',
      confidence: 'low',
      detectedLanguage: 'en',
      transcript: params.transcript,
      clarificationQuestion: 'Could not clearly parse that command. Please confirm below.',
    };
  }

  // Normalize category name against existing categories or fall back to Inbox
  let matchedCategoryName = parsed.categoryName || 'Inbox';
  const exactCat = params.categories.find(
    (c) => c.name.toLowerCase() === matchedCategoryName.toLowerCase(),
  );
  matchedCategoryName = exactCat ? exactCat.name : 'Inbox';

  // Validate dueAt ISO string if present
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
