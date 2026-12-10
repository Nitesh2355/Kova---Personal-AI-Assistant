import type {
  Category,
  Item,
  VoiceInterpretationResult,
  VoiceLanguage,
} from '../shared/types.ts';
import { supabase } from './supabase.ts';

async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Please sign in to use the AI voice assistant.');
  }
  return token;
}

async function postAi<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const token = await getAccessToken();
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    let message = `AI request failed (${response.status})`;
    try {
      const parsed = (await response.json()) as { error?: string };
      if (parsed?.error) message = parsed.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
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
    return postAi('/api/ai/interpret', {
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
    });
  },
};
