import type { AiChatMessage, AiConversation } from '../shared/types.ts';
import { supabase } from './supabase.ts';

export const CONVERSATIONS_PAGE_SIZE = 20;
export const MESSAGES_PAGE_SIZE = 20;
const MAX_STORED_MESSAGE_CHARS = 8_000;
const MAX_CONVERSATION_TITLE_CHARS = 80;
const MAX_CONVERSATION_SUMMARY_CHARS = 1_200;

interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  summary: string;
  summary_message_count: number;
  message_count: number;
  last_message_at: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  client_message_id: string | null;
  created_at: string;
}

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(error.message?.includes('Could not find the table')) ||
    Boolean(error.message?.includes('does not exist'))
  );
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `kova-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function mapConversation(row: ConversationRow): AiConversation {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title || 'New chat',
    summary: row.summary || '',
    summaryMessageCount: Math.max(0, Number(row.summary_message_count) || 0),
    messageCount: Math.max(0, Number(row.message_count) || 0),
    lastMessageAt: row.last_message_at || row.updated_at || row.created_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  };
}

function mapMessage(row: MessageRow): AiChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    clientMessageId: row.client_message_id,
    createdAt: row.created_at,
  };
}

// Graceful per-user localStorage fallback when optional Supabase chat tables are not yet migrated
const localConversationsKey = (userId: string) => `kova.aiConversations.v1.${userId}`;
const localMessagesKey = (userId: string, convId: string) =>
  `kova.aiMessages.v1.${userId}.${convId}`;
const lastActiveConvKey = (userId: string) => `kova.aiLastConv.v1.${userId}`;

function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function removeLocal(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function deriveConversationTitle(firstMessage: string): string {
  const cleaned = firstMessage
    .replace(/\s+/g, ' ')
    .replace(/^[#>*•-]+\s*/, '')
    .trim();
  if (!cleaned) return 'New chat';
  if (cleaned.length <= 48) return cleaned;
  const sliced = cleaned.slice(0, 48);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

export function getLastActiveConversationId(userId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(lastActiveConvKey(userId));
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setLastActiveConversationId(userId: string, conversationId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (conversationId) {
      window.localStorage.setItem(lastActiveConvKey(userId), conversationId);
    } else {
      window.localStorage.removeItem(lastActiveConvKey(userId));
    }
  } catch {
    // Ignore storage errors
  }
}

async function migrateLocalHistoryToCloud(userId: string): Promise<void> {
  const localConversations = readLocal<AiConversation[]>(localConversationsKey(userId), []);
  if (localConversations.length === 0) return;

  // Preserve existing device-local conversations and messages when cloud history is first enabled.
  for (const conv of localConversations) {
    const { error: convError } = await supabase.from('ai_conversations').upsert({
      id: conv.id,
      user_id: userId,
      title: conv.title || 'New chat',
      summary: conv.summary || '',
      summary_message_count: conv.summaryMessageCount || 0,
      message_count: conv.messageCount || 0,
      last_message_at: conv.lastMessageAt || conv.updatedAt || conv.createdAt,
      created_at: conv.createdAt,
      updated_at: conv.updatedAt || conv.createdAt,
    }, { onConflict: 'id', ignoreDuplicates: true });
    if (convError) throw new Error(convError.message || 'Could not migrate local chat history.');

    const localMessages = readLocal<AiChatMessage[]>(localMessagesKey(userId, conv.id), []);
    for (const msg of localMessages) {
      const { error: messageError } = await supabase.from('ai_messages').upsert({
        id: msg.id,
        conversation_id: conv.id,
        user_id: userId,
        role: msg.role,
        content: msg.content.slice(0, MAX_STORED_MESSAGE_CHARS),
        client_message_id: msg.clientMessageId || msg.id,
        created_at: msg.createdAt,
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (messageError) throw new Error(messageError.message || 'Could not migrate local chat messages.');
    }
  }

  // Remove local copies only after every conversation and message was safely uploaded.
  for (const conv of localConversations) removeLocal(localMessagesKey(userId, conv.id));
  removeLocal(localConversationsKey(userId));
}

export const chatHistoryRepo = {
  async listConversations(
    userId: string,
    options?: { limit?: number; beforeLastMessageAt?: string | null },
  ): Promise<{ conversations: AiConversation[]; hasMore: boolean; cloudReady: boolean }> {
    const limit = Math.max(1, Math.min(50, options?.limit ?? CONVERSATIONS_PAGE_SIZE));
    const fetchCount = limit + 1;

    let query = supabase
      .from('ai_conversations')
      .select(
        'id, user_id, title, summary, summary_message_count, message_count, last_message_at, created_at, updated_at',
      )
      .eq('user_id', userId)
      .order('last_message_at', { ascending: false })
      .limit(fetchCount);

    if (options?.beforeLastMessageAt) {
      query = query.lt('last_message_at', options.beforeLastMessageAt);
    }

    const { data, error } = await query;

    if (!error) {
      await migrateLocalHistoryToCloud(userId);
      // Re-read after migration so this device immediately sees its imported local chats.
      const { data: refreshed, error: refreshError } = await supabase
        .from('ai_conversations')
        .select('id, user_id, title, summary, summary_message_count, message_count, last_message_at, created_at, updated_at')
        .eq('user_id', userId)
        .order('last_message_at', { ascending: false })
        .limit(fetchCount);
      if (refreshError) throw new Error(refreshError.message || 'Could not refresh migrated chat history.');
      const refreshedRows = (refreshed as ConversationRow[]) || [];
      return {
        conversations: refreshedRows.slice(0, limit).map(mapConversation),
        hasMore: refreshedRows.length > limit,
        cloudReady: true,
      };
    }

    if (error) {
      if (isMissingTable(error)) {
        const all = readLocal<AiConversation[]>(localConversationsKey(userId), []).sort(
          (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime(),
        );
        const filtered = options?.beforeLastMessageAt
          ? all.filter((c) => c.lastMessageAt < options.beforeLastMessageAt!)
          : all;
        const page = filtered.slice(0, limit);
        return {
          conversations: page,
          hasMore: filtered.length > limit,
          cloudReady: false,
        };
      }
      throw new Error(error.message || 'Could not load chat conversations.');
    }

    const rows = (data as ConversationRow[]) || [];
    const hasMore = rows.length > limit;
    const conversations = rows.slice(0, limit).map(mapConversation);
    return { conversations, hasMore, cloudReady: true };
  },

  async listMessages(
    userId: string,
    conversationId: string,
    options?: { limit?: number; beforeCreatedAt?: string | null },
  ): Promise<{ messages: AiChatMessage[]; hasMore: boolean; cloudReady: boolean }> {
    const limit = Math.max(1, Math.min(50, options?.limit ?? MESSAGES_PAGE_SIZE));
    const fetchCount = limit + 1;

    let query = supabase
      .from('ai_messages')
      .select('id, conversation_id, user_id, role, content, client_message_id, created_at')
      .eq('user_id', userId)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(fetchCount);

    if (options?.beforeCreatedAt) {
      query = query.lt('created_at', options.beforeCreatedAt);
    }

    const { data, error } = await query;

    if (error) {
      if (isMissingTable(error)) {
        const all = readLocal<AiChatMessage[]>(localMessagesKey(userId, conversationId), []).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
        const filtered = options?.beforeCreatedAt
          ? all.filter((m) => m.createdAt < options.beforeCreatedAt!)
          : all;
        const pageDesc = filtered.slice(0, limit);
        return {
          messages: pageDesc.reverse(),
          hasMore: filtered.length > limit,
          cloudReady: false,
        };
      }
      throw new Error(error.message || 'Could not load conversation messages.');
    }

    const rows = (data as MessageRow[]) || [];
    const hasMore = rows.length > limit;
    // Reverse descending keyset page back to chronological order for display
    const messages = rows.slice(0, limit).reverse().map(mapMessage);
    return { messages, hasMore, cloudReady: true };
  },

  async createConversation(
    userId: string,
    params?: { title?: string },
  ): Promise<{ conversation: AiConversation; cloudReady: boolean }> {
    const cleanTitle = (params?.title || 'New chat')
      .trim()
      .slice(0, MAX_CONVERSATION_TITLE_CHARS) || 'New chat';
    const now = new Date().toISOString();

    const { data, error } = await supabase
      .from('ai_conversations')
      .insert({
        user_id: userId,
        title: cleanTitle,
        summary: '',
        summary_message_count: 0,
        message_count: 0,
        last_message_at: now,
      })
      .select(
        'id, user_id, title, summary, summary_message_count, message_count, last_message_at, created_at, updated_at',
      )
      .single();

    if (error) {
      if (isMissingTable(error)) {
        const localConv: AiConversation = {
          id: makeUuid(),
          userId,
          title: cleanTitle,
          summary: '',
          summaryMessageCount: 0,
          messageCount: 0,
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        };
        const existing = readLocal<AiConversation[]>(localConversationsKey(userId), []);
        writeLocal(localConversationsKey(userId), [localConv, ...existing].slice(0, 100));
        return { conversation: localConv, cloudReady: false };
      }
      throw new Error(error.message || 'Could not create conversation.');
    }

    return { conversation: mapConversation(data as ConversationRow), cloudReady: true };
  },

  async saveMessage(
    userId: string,
    params: {
      conversationId: string;
      role: 'user' | 'assistant';
      content: string;
      clientMessageId: string;
    },
  ): Promise<AiChatMessage> {
    // Store lightweight text only (never raw audio blobs or base64 data)
    const cleanContent = params.content.trim().slice(0, MAX_STORED_MESSAGE_CHARS);
    if (!cleanContent) {
      throw new Error('Cannot save an empty message.');
    }
    const clientMsgId = params.clientMessageId.trim().slice(0, 80);

    const { data, error } = await supabase
      .from('ai_messages')
      .insert({
        conversation_id: params.conversationId,
        user_id: userId,
        role: params.role,
        content: cleanContent,
        client_message_id: clientMsgId,
      })
      .select('id, conversation_id, user_id, role, content, client_message_id, created_at')
      .single();

    if (error) {
      // Idempotency guard: if a duplicate insert races on client_message_id, fetch existing row
      if (error.code === '23505') {
        const { data: existingRow } = await supabase
          .from('ai_messages')
          .select('id, conversation_id, user_id, role, content, client_message_id, created_at')
          .eq('user_id', userId)
          .eq('conversation_id', params.conversationId)
          .eq('client_message_id', clientMsgId)
          .maybeSingle();
        if (existingRow) {
          return mapMessage(existingRow as MessageRow);
        }
      }

      if (isMissingTable(error)) {
        const existing = readLocal<AiChatMessage[]>(
          localMessagesKey(userId, params.conversationId),
          [],
        );
        const dup = existing.find((m) => m.clientMessageId === clientMsgId);
        if (dup) return dup;
        const localMsg: AiChatMessage = {
          id: makeUuid(),
          conversationId: params.conversationId,
          role: params.role,
          content: cleanContent,
          clientMessageId: clientMsgId,
          createdAt: new Date().toISOString(),
        };
        writeLocal(localMessagesKey(userId, params.conversationId), [...existing, localMsg].slice(-200));
        return localMsg;
      }

      throw new Error(error.message || 'Could not save message.');
    }

    return mapMessage(data as MessageRow);
  },

  async updateConversation(
    userId: string,
    conversationId: string,
    patch: {
      title?: string;
      summary?: string;
      summaryMessageCount?: number;
      messageCount?: number;
      lastMessageAt?: string;
    },
  ): Promise<AiConversation> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.title !== undefined) {
      dbPatch.title = patch.title.trim().slice(0, MAX_CONVERSATION_TITLE_CHARS) || 'New chat';
    }
    if (patch.summary !== undefined) {
      dbPatch.summary = patch.summary.trim().slice(0, MAX_CONVERSATION_SUMMARY_CHARS);
    }
    if (patch.summaryMessageCount !== undefined) {
      dbPatch.summary_message_count = Math.max(0, Math.round(patch.summaryMessageCount));
    }
    if (patch.messageCount !== undefined) {
      dbPatch.message_count = Math.max(0, Math.round(patch.messageCount));
    }
    if (patch.lastMessageAt !== undefined) {
      dbPatch.last_message_at = patch.lastMessageAt;
    }

    const { data, error } = await supabase
      .from('ai_conversations')
      .update(dbPatch)
      .eq('id', conversationId)
      .eq('user_id', userId)
      .select(
        'id, user_id, title, summary, summary_message_count, message_count, last_message_at, created_at, updated_at',
      )
      .single();

    if (error) {
      if (isMissingTable(error)) {
        const now = new Date().toISOString();
        const existing = readLocal<AiConversation[]>(localConversationsKey(userId), []);
        let updatedConv: AiConversation | null = null;
        const next = existing.map((c) => {
          if (c.id !== conversationId) return c;
          updatedConv = {
            ...c,
            title:
              patch.title !== undefined
                ? patch.title.trim().slice(0, MAX_CONVERSATION_TITLE_CHARS) || 'New chat'
                : c.title,
            summary:
              patch.summary !== undefined
                ? patch.summary.trim().slice(0, MAX_CONVERSATION_SUMMARY_CHARS)
                : c.summary,
            summaryMessageCount:
              patch.summaryMessageCount !== undefined
                ? Math.max(0, Math.round(patch.summaryMessageCount))
                : c.summaryMessageCount,
            messageCount:
              patch.messageCount !== undefined
                ? Math.max(0, Math.round(patch.messageCount))
                : c.messageCount,
            lastMessageAt: patch.lastMessageAt ?? c.lastMessageAt,
            updatedAt: now,
          };
          return updatedConv;
        });
        writeLocal(localConversationsKey(userId), next);
        if (!updatedConv) throw new Error('Conversation not found.');
        return updatedConv;
      }
      throw new Error(error.message || 'Could not update conversation.');
    }

    return mapConversation(data as ConversationRow);
  },

  async deleteConversation(userId: string, conversationId: string): Promise<void> {
    const { error } = await supabase
      .from('ai_conversations')
      .delete()
      .eq('id', conversationId)
      .eq('user_id', userId);

    if (error) {
      if (isMissingTable(error)) {
        const existing = readLocal<AiConversation[]>(localConversationsKey(userId), []);
        writeLocal(
          localConversationsKey(userId),
          existing.filter((c) => c.id !== conversationId),
        );
        removeLocal(localMessagesKey(userId, conversationId));
        return;
      }
      throw new Error(error.message || 'Could not delete conversation.');
    }
  },

  async clearAllConversations(userId: string): Promise<void> {
    const { error } = await supabase
      .from('ai_conversations')
      .delete()
      .eq('user_id', userId);

    if (error) {
      if (isMissingTable(error)) {
        const existing = readLocal<AiConversation[]>(localConversationsKey(userId), []);
        for (const conv of existing) {
          removeLocal(localMessagesKey(userId, conv.id));
        }
        writeLocal(localConversationsKey(userId), []);
        return;
      }
      throw new Error(error.message || 'Could not clear chat history.');
    }
  },
};
