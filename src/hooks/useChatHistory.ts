import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { aiApi } from '../lib/api.ts';
import { supabase } from '../lib/supabase.ts';
import {
  chatHistoryRepo,
  CONVERSATIONS_PAGE_SIZE,
  deriveConversationTitle,
  getLastActiveConversationId,
  MESSAGES_PAGE_SIZE,
  setLastActiveConversationId,
} from '../lib/chatHistoryRepository.ts';
import type {
  AiActionExecutionResponse,
  AiActionProposalStatus,
  AiChatMessage,
  AiConversation,
  Category,
  Habit,
  HabitLog,
  Item,
  KovaEvent,
  ProductivityMetrics,
  VoiceLanguage,
} from '../shared/types.ts';

export const CHAT_CONTEXT_WINDOW = 15;
const SUMMARY_MIN_OVERFLOW = 6;

export interface ChatWorkspaceContextPayload {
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
}

function makeClientMessageId(prefix: 'u' | 'a'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function mergeUniqueMessages(older: AiChatMessage[], newer: AiChatMessage[]): AiChatMessage[] {
  const seen = new Set<string>();
  const merged: AiChatMessage[] = [];
  for (const msg of [...older, ...newer]) {
    const key = msg.id || msg.clientMessageId || `${msg.role}-${msg.createdAt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(msg);
  }
  return merged;
}

function mergeUniqueConversations(
  existing: AiConversation[],
  incoming: AiConversation[],
): AiConversation[] {
  const seen = new Set<string>();
  const merged: AiConversation[] = [];
  for (const conv of [...existing, ...incoming]) {
    if (seen.has(conv.id)) continue;
    seen.add(conv.id);
    merged.push(conv);
  }
  return merged;
}

export function useChatHistory(params: { userId: string | null; enabled: boolean }) {
  const { userId, enabled } = params;

  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false);

  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [loadingMoreMessages, setLoadingMoreMessages] = useState(false);

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cloudReady, setCloudReady] = useState(true);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const initializedUserIdRef = useRef<string | null>(null);
  const messageFetchSeqRef = useRef(0);
  const inFlightSendRef = useRef(false);
  const failedTurnRef = useRef<{
    conversationId: string;
    userMessage: AiChatMessage;
  } | null>(null);

  const conversationsRef = useRef<AiConversation[]>(conversations);
  conversationsRef.current = conversations;
  const messagesRef = useRef<AiChatMessage[]>(messages);
  messagesRef.current = messages;
  const activeConversationIdRef = useRef<string | null>(activeConversationId);
  activeConversationIdRef.current = activeConversationId;

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
  );

  // Reset cleanly on sign-out or account switch
  useEffect(() => {
    if (!userId || (initializedUserIdRef.current && initializedUserIdRef.current !== userId)) {
      initializedUserIdRef.current = null;
      messageFetchSeqRef.current += 1;
      inFlightSendRef.current = false;
      failedTurnRef.current = null;
      setConversations([]);
      setHasMoreConversations(false);
      setConversationsLoading(false);
      setLoadingMoreConversations(false);
      setActiveConversationId(null);
      setMessages([]);
      setHasMoreMessages(false);
      setMessagesLoading(false);
      setLoadingMoreMessages(false);
      setSending(false);
      setError(null);
      setLastFailedPrompt(null);
    }
  }, [userId]);

  const loadConversationMessagesPage1 = useCallback(
    async (uid: string, conversationId: string) => {
      const seq = ++messageFetchSeqRef.current;
      setMessagesLoading(true);
      setError(null);
      try {
        const res = await chatHistoryRepo.listMessages(uid, conversationId, {
          limit: MESSAGES_PAGE_SIZE,
        });
        if (seq !== messageFetchSeqRef.current) return;
        setMessages(res.messages);
        setHasMoreMessages(res.hasMore);
        setCloudReady(res.cloudReady);
      } catch (err: unknown) {
        if (seq !== messageFetchSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Could not load conversation messages.');
      } finally {
        if (seq === messageFetchSeqRef.current) {
          setMessagesLoading(false);
        }
      }
    },
    [],
  );

  // Lazy-load conversation history ONLY when the user opens Kova AI
  useEffect(() => {
    if (!userId || !enabled) return;
    if (initializedUserIdRef.current === userId) return;

    let cancelled = false;
    initializedUserIdRef.current = userId;
    setConversationsLoading(true);
    setError(null);

    void (async () => {
      try {
        const res = await chatHistoryRepo.listConversations(userId, {
          limit: CONVERSATIONS_PAGE_SIZE,
        });
        if (cancelled) return;
        setConversations(res.conversations);
        setHasMoreConversations(res.hasMore);
        setCloudReady(res.cloudReady);

        // Restore the last active conversation if still present, otherwise open the latest one
        const storedId = getLastActiveConversationId(userId);
        const target =
          (storedId && res.conversations.find((c) => c.id === storedId)) ||
          res.conversations[0] ||
          null;

        if (target) {
          setActiveConversationId(target.id);
          setLastActiveConversationId(userId, target.id);
          await loadConversationMessagesPage1(userId, target.id);
        } else {
          setActiveConversationId(null);
          setMessages([]);
          setHasMoreMessages(false);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        initializedUserIdRef.current = null;
        setError(err instanceof Error ? err.message : 'Could not load chat history.');
      } finally {
        if (!cancelled) {
          setConversationsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, enabled, loadConversationMessagesPage1]);

  // Keep chat history synchronized across phone, desktop, and other signed-in devices.
  useEffect(() => {
    if (!userId || !enabled || !cloudReady) return;
    let active = true;
    const channel = supabase
      .channel(`kova-chat-history-${userId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'ai_conversations',
        filter: `user_id=eq.${userId}`,
      }, async () => {
        try {
          const res = await chatHistoryRepo.listConversations(userId, {
            limit: Math.max(CONVERSATIONS_PAGE_SIZE, conversationsRef.current.length),
          });
          if (!active) return;
          setConversations(res.conversations);
          setHasMoreConversations(res.hasMore);
        } catch {
          // A transient realtime refresh should not interrupt the current chat.
        }
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'ai_messages',
        filter: `user_id=eq.${userId}`,
      }, async (payload) => {
        const row = (payload.new || payload.old) as { conversation_id?: string } | undefined;
        const conversationId = row?.conversation_id;
        if (!active || !conversationId || activeConversationIdRef.current !== conversationId) return;
        await loadConversationMessagesPage1(userId, conversationId);
      })
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [userId, enabled, cloudReady, loadConversationMessagesPage1]);

  const selectConversation = useCallback(
    async (conversationId: string) => {
      if (!userId) return;
      if (conversationId === activeConversationIdRef.current && messagesRef.current.length > 0) {
        return;
      }
      failedTurnRef.current = null;
      setLastFailedPrompt(null);
      setActiveConversationId(conversationId);
      setLastActiveConversationId(userId, conversationId);
      setMessages([]);
      setHasMoreMessages(false);
      await loadConversationMessagesPage1(userId, conversationId);
    },
    [userId, loadConversationMessagesPage1],
  );

  const loadMoreConversations = useCallback(async () => {
    if (!userId || !hasMoreConversations || loadingMoreConversations) return;
    const last = conversationsRef.current[conversationsRef.current.length - 1];
    if (!last) return;

    setLoadingMoreConversations(true);
    setError(null);
    try {
      const res = await chatHistoryRepo.listConversations(userId, {
        limit: CONVERSATIONS_PAGE_SIZE,
        beforeLastMessageAt: last.lastMessageAt,
      });
      setConversations((prev) => mergeUniqueConversations(prev, res.conversations));
      setHasMoreConversations(res.hasMore);
      setCloudReady(res.cloudReady);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load more conversations.');
    } finally {
      setLoadingMoreConversations(false);
    }
  }, [userId, hasMoreConversations, loadingMoreConversations]);

  const loadOlderMessages = useCallback(async (): Promise<number> => {
    const convId = activeConversationIdRef.current;
    if (!userId || !convId || !hasMoreMessages || loadingMoreMessages) return 0;
    const oldest = messagesRef.current[0];
    if (!oldest) return 0;

    const seq = messageFetchSeqRef.current;
    setLoadingMoreMessages(true);
    setError(null);
    try {
      const res = await chatHistoryRepo.listMessages(userId, convId, {
        limit: MESSAGES_PAGE_SIZE,
        beforeCreatedAt: oldest.createdAt,
      });
      if (seq !== messageFetchSeqRef.current || activeConversationIdRef.current !== convId) {
        return 0;
      }
      setMessages((prev) => mergeUniqueMessages(res.messages, prev));
      setHasMoreMessages(res.hasMore);
      return res.messages.length;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load older messages.');
      return 0;
    } finally {
      setLoadingMoreMessages(false);
    }
  }, [userId, hasMoreMessages, loadingMoreMessages]);

  const startNewChat = useCallback(() => {
    messageFetchSeqRef.current += 1;
    failedTurnRef.current = null;
    setActiveConversationId(null);
    setMessages([]);
    setHasMoreMessages(false);
    setMessagesLoading(false);
    setError(null);
    setLastFailedPrompt(null);
    if (userId) {
      setLastActiveConversationId(userId, null);
    }
  }, [userId]);

  const renameConversation = useCallback(
    async (conversationId: string, newTitle: string) => {
      if (!userId) return;
      const cleaned = newTitle.trim();
      if (!cleaned) return;
      setError(null);
      try {
        const updated = await chatHistoryRepo.updateConversation(userId, conversationId, {
          title: cleaned,
        });
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, ...updated } : c)),
        );
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not rename conversation.');
        throw err;
      }
    },
    [userId],
  );

  const deleteConversation = useCallback(
    async (conversationId: string) => {
      if (!userId) return;
      setError(null);
      try {
        await chatHistoryRepo.deleteConversation(userId, conversationId);
        const remaining = conversationsRef.current.filter((c) => c.id !== conversationId);
        setConversations(remaining);

        if (activeConversationIdRef.current === conversationId) {
          failedTurnRef.current = null;
          setLastFailedPrompt(null);
          const nextConv = remaining[0] || null;
          if (nextConv) {
            setActiveConversationId(nextConv.id);
            setLastActiveConversationId(userId, nextConv.id);
            await loadConversationMessagesPage1(userId, nextConv.id);
          } else {
            setActiveConversationId(null);
            setLastActiveConversationId(userId, null);
            setMessages([]);
            setHasMoreMessages(false);
          }
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not delete conversation.');
        throw err;
      }
    },
    [userId, loadConversationMessagesPage1],
  );

  const clearAllHistory = useCallback(async () => {
    if (!userId) return;
    setError(null);
    try {
      await chatHistoryRepo.clearAllConversations(userId);
      messageFetchSeqRef.current += 1;
      failedTurnRef.current = null;
      setConversations([]);
      setHasMoreConversations(false);
      setActiveConversationId(null);
      setMessages([]);
      setHasMoreMessages(false);
      setLastFailedPrompt(null);
      setLastActiveConversationId(userId, null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not clear chat history.');
      throw err;
    }
  }, [userId]);

  const sendMessage = useCallback(
    async (rawText: string, workspacePayload: ChatWorkspaceContextPayload) => {
      if (!userId) return;
      const cleaned = rawText.trim();
      if (!cleaned || inFlightSendRef.current) return;

      inFlightSendRef.current = true;
      setSending(true);
      setError(null);
      setLastFailedPrompt(cleaned);

      try {
        let targetConvId = activeConversationIdRef.current;
        let currentConv =
          (targetConvId && conversationsRef.current.find((c) => c.id === targetConvId)) || null;

        // Check if this is a retry of an already-saved user turn to prevent duplicate DB rows
        const retryingSavedTurn =
          failedTurnRef.current &&
          failedTurnRef.current.conversationId === targetConvId &&
          failedTurnRef.current.userMessage.content === cleaned
            ? failedTurnRef.current.userMessage
            : null;

        let priorMessages: AiChatMessage[];
        let savedUserMessage: AiChatMessage;

        if (retryingSavedTurn && targetConvId) {
          savedUserMessage = retryingSavedTurn;
          priorMessages = messagesRef.current.filter((m) => m.id !== retryingSavedTurn.id);
        } else {
          priorMessages = messagesRef.current;

          if (!currentConv) {
            const title = deriveConversationTitle(cleaned);
            const created = await chatHistoryRepo.createConversation(userId, { title });
            currentConv = created.conversation;
            targetConvId = currentConv.id;
            setCloudReady(created.cloudReady);
            setActiveConversationId(currentConv.id);
            setLastActiveConversationId(userId, currentConv.id);
            setConversations((prev) => [currentConv!, ...prev.filter((c) => c.id !== currentConv!.id)]);
          } else {
            targetConvId = currentConv.id;
          }

          const userClientMsgId = makeClientMessageId('u');
          const optimisticUserMsg: AiChatMessage = {
            id: `temp-${userClientMsgId}`,
            conversationId: targetConvId,
            role: 'user',
            content: cleaned,
            clientMessageId: userClientMsgId,
            createdAt: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, optimisticUserMsg]);

          savedUserMessage = await chatHistoryRepo.saveMessage(userId, {
            conversationId: targetConvId,
            role: 'user',
            content: cleaned,
            clientMessageId: userClientMsgId,
          });

          if (activeConversationIdRef.current === targetConvId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === optimisticUserMsg.id ? savedUserMessage : m)),
            );
          }

          const nextUserCount = Math.max(
            (currentConv.messageCount || 0) + 1,
            priorMessages.length + 1,
          );
          const updatedAfterUser = await chatHistoryRepo.updateConversation(userId, targetConvId, {
            lastMessageAt: savedUserMessage.createdAt,
            messageCount: nextUserCount,
          });
          currentConv = updatedAfterUser;
          setConversations((prev) => [
            updatedAfterUser,
            ...prev.filter((c) => c.id !== targetConvId),
          ]);

          failedTurnRef.current = {
            conversationId: targetConvId,
            userMessage: savedUserMessage,
          };
        }

        // Send ONLY the latest 15 messages of the current conversation + compact rolling summary
        const recentHistory = priorMessages.slice(-CHAT_CONTEXT_WINDOW);
        const totalPriorCount = Math.max(
          priorMessages.length,
          Math.max(0, (currentConv?.messageCount || 0) - 1),
        );
        const overflowCount = Math.max(0, totalPriorCount - CHAT_CONTEXT_WINDOW);
        const alreadySummarized = currentConv?.summaryMessageCount || 0;
        const unsummarizedOverflow = overflowCount - alreadySummarized;

        let olderMessagesToSummarize:
          | Array<{ role: 'user' | 'assistant'; content: string }>
          | undefined;

        if (
          unsummarizedOverflow >= SUMMARY_MIN_OVERFLOW &&
          priorMessages.length > CHAT_CONTEXT_WINDOW
        ) {
          const loadedOverflow = priorMessages.slice(0, priorMessages.length - CHAT_CONTEXT_WINDOW);
          const sliceCount = Math.min(12, unsummarizedOverflow);
          olderMessagesToSummarize = loadedOverflow
            .slice(-sliceCount)
            .map((m) => ({ role: m.role, content: m.content }));
        }

        const aiResult = await aiApi.chat({
          message: cleaned,
          history: recentHistory,
          conversationSummary: currentConv?.summary || undefined,
          olderMessagesToSummarize,
          ...workspacePayload,
        });

        failedTurnRef.current = null;
        setLastFailedPrompt(null);

        const assistantClientMsgId = makeClientMessageId('a');
        const savedAssistantMsg = await chatHistoryRepo.saveMessage(userId, {
          conversationId: targetConvId,
          role: 'assistant',
          content: aiResult.reply,
          clientMessageId: assistantClientMsgId,
        });

        const enrichedAssistantMsg: AiChatMessage = aiResult.actionProposal
          ? {
              ...savedAssistantMsg,
              actionProposal: aiResult.actionProposal,
              proposalStatus: 'pending',
              executionOutcome: null,
            }
          : savedAssistantMsg;

        if (activeConversationIdRef.current === targetConvId) {
          setMessages((prev) => mergeUniqueMessages(prev, [enrichedAssistantMsg]));
        }

        const nextTotalCount = Math.max(
          (currentConv?.messageCount || 0) + 1,
          priorMessages.length + 2,
        );
        const convPatch: {
          lastMessageAt: string;
          messageCount: number;
          summary?: string;
          summaryMessageCount?: number;
        } = {
          lastMessageAt: savedAssistantMsg.createdAt,
          messageCount: nextTotalCount,
        };

        if (aiResult.updatedSummary) {
          convPatch.summary = aiResult.updatedSummary;
          convPatch.summaryMessageCount = overflowCount;
        }

        const updatedAfterReply = await chatHistoryRepo.updateConversation(
          userId,
          targetConvId,
          convPatch,
        );
        setConversations((prev) => [
          updatedAfterReply,
          ...prev.filter((c) => c.id !== targetConvId),
        ]);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Kova AI could not respond right now.';
        setError(msg);
        throw err;
      } finally {
        inFlightSendRef.current = false;
        setSending(false);
      }
    },
    [userId],
  );

  const updateMessageProposalState = useCallback(
    (
      messageId: string,
      patch: {
        proposalStatus: AiActionProposalStatus;
        executionOutcome?: AiActionExecutionResponse | null;
      },
    ) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                proposalStatus: patch.proposalStatus,
                ...(patch.executionOutcome !== undefined
                  ? { executionOutcome: patch.executionOutcome }
                  : {}),
              }
            : m,
        ),
      );
    },
    [],
  );

  const appendAssistantSummaryNote = useCallback(
    async (text: string) => {
      const convId = activeConversationIdRef.current;
      if (!userId || !convId || !text.trim()) return;
      try {
        const saved = await chatHistoryRepo.saveMessage(userId, {
          conversationId: convId,
          role: 'assistant',
          content: text.trim(),
          clientMessageId: makeClientMessageId('a'),
        });
        if (activeConversationIdRef.current === convId) {
          setMessages((prev) => mergeUniqueMessages(prev, [saved]));
        }
        const currentConv = conversationsRef.current.find((c) => c.id === convId);
        const updated = await chatHistoryRepo.updateConversation(userId, convId, {
          lastMessageAt: saved.createdAt,
          messageCount: Math.max((currentConv?.messageCount || 0) + 1, messagesRef.current.length + 1),
        });
        setConversations((prev) => [updated, ...prev.filter((c) => c.id !== convId)]);
      } catch {
        // Non-fatal; execution already succeeded
      }
    },
    [userId],
  );

  return {
    conversations,
    hasMoreConversations,
    conversationsLoading,
    loadingMoreConversations,
    activeConversationId,
    activeConversation,
    messages,
    hasMoreMessages,
    messagesLoading,
    loadingMoreMessages,
    sending,
    error,
    cloudReady,
    lastFailedPrompt,
    selectConversation,
    loadMoreConversations,
    loadOlderMessages,
    startNewChat,
    renameConversation,
    deleteConversation,
    clearAllHistory,
    sendMessage,
    updateMessageProposalState,
    appendAssistantSummaryNote,
  };
}
