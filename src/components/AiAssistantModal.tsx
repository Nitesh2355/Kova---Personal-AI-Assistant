import {
  BarChart3,
  Check,
  ChevronUp,
  History,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useVoiceAssistant } from '../hooks/useVoiceAssistant.ts';
import type {
  AiActionProposalBundle,
  AiChatMessage,
  AiConversation,
  AiRecommendation,
  Category,
  Item,
  KovaEvent,
  Profile,
} from '../shared/types.ts';
import { AiActionApprovalCard } from './AiActionApprovalCard.tsx';
import { KovaAiIcon } from './NavIcons.tsx';
import { RecommendationCard } from './RecommendationCard.tsx';
import { VoiceRecorderBar } from './VoiceRecorderBar.tsx';

interface AiAssistantModalProps {
  open: boolean;
  initialTab?: 'chat' | 'recommendations';
  profile: Profile;
  categories: Category[];
  items: Item[];
  events: KovaEvent[];
  conversations: AiConversation[];
  hasMoreConversations: boolean;
  conversationsLoading: boolean;
  loadingMoreConversations: boolean;
  activeConversation: AiConversation | null;
  messages: AiChatMessage[];
  hasMoreMessages: boolean;
  messagesLoading: boolean;
  loadingMoreMessages: boolean;
  chatLoading: boolean;
  chatError: string | null;
  lastFailedPrompt: string | null;
  weeklyReviewContext: string | null;
  recommendations: AiRecommendation[];
  recommendationsLoading: boolean;
  recommendationsError: string | null;
  onClose: () => void;
  onSelectConversation: (conversationId: string) => Promise<void>;
  onLoadMoreConversations: () => Promise<void>;
  onLoadOlderMessages: () => Promise<number>;
  onNewChat: () => void;
  onRenameConversation: (conversationId: string, title: string) => Promise<void>;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onClearAllHistory: () => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
  onApplyActionProposal: (
    messageId: string,
    proposal: AiActionProposalBundle,
    approvedActionIds: string[],
  ) => Promise<void>;
  onCancelActionProposal: (messageId: string, proposal: AiActionProposalBundle) => void;
  onClearWeeklyContext: () => void;
  onRefreshRecommendations: () => Promise<void>;
  onApplyRecommendation: (rec: AiRecommendation) => Promise<void>;
  onSaveEditedRecommendation: (rec: AiRecommendation) => Promise<void>;
  onRefineRecommendation: (
    rec: AiRecommendation,
    instruction: string,
  ) => Promise<{ recommendation: AiRecommendation; assistantNote: string }>;
  onDismissRecommendation: (rec: AiRecommendation) => Promise<void>;
  onOpenInsights: () => void;
}

const SUGGESTED_QUESTIONS = [
  'Create a task to complete my project tomorrow at 10 AM',
  'What tasks are overdue?',
  'Show my upcoming events',
  'Add a new category named Travel',
  'How productive was I this week?',
  'Find all my YouTube-related ideas',
];

function formatRelativeTimestamp(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(
      new Date(ts),
    );
  } catch {
    return '';
  }
}

function renderInlineMarkdown(text: string, keyPrefix: string) {
  const tokenPattern = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|\x60[^\x60]+\x60|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIndex = 0;

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-inline-${tokenIndex++}`;
    if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(<strong key={key} className="font-semibold">{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('`')) {
      nodes.push(<code key={key} className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[0.92em] break-words">{token.slice(1, -1)}</code>);
    } else {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (link) {
        nodes.push(<a key={key} href={link[2]} target="_blank" rel="noopener noreferrer" className="text-[#8215F5] underline underline-offset-2 break-all">{link[1]}</a>);
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function renderFormattedReply(content: string) {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const raw = lines[index];
    const line = raw.trim();

    if (!line) {
      index += 1;
      continue;
    }

    if (line.startsWith('```')) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(
        <pre key={`block-${index}`} className="max-w-full overflow-x-auto rounded-lg bg-black/5 dark:bg-white/10 p-3 text-xs leading-relaxed font-mono whitespace-pre"><code>{codeLines.join('\n')}</code></pre>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const className = level === 1 ? 'text-base font-bold' : level === 2 ? 'text-[15px] font-semibold' : 'text-sm font-semibold';
      blocks.push(<p key={`block-${index}`} className={className}>{renderInlineMarkdown(heading[2], `h-${index}`)}</p>);
      index += 1;
      continue;
    }

    if (/^([-*_])\1\1+$/.test(line)) {
      blocks.push(<hr key={`block-${index}`} className="border-edge my-2" />);
      index += 1;
      continue;
    }

    const isUnordered = /^[-*•]\s+/.test(line);
    const isOrdered = /^\d+[.)]\s+/.test(line);
    if (isUnordered || isOrdered) {
      const items: React.ReactNode[] = [];
      const listKey = index;
      while (index < lines.length) {
        const itemLine = lines[index].trim();
        const itemMatch = isUnordered
          ? itemLine.match(/^[-*•]\s+(.*)$/)
          : itemLine.match(/^\d+[.)]\s+(.*)$/);
        if (!itemMatch) break;
        items.push(<li key={`item-${index}`}>{renderInlineMarkdown(itemMatch[1], `li-${index}`)}</li>);
        index += 1;
      }
      const ListTag = isOrdered ? 'ol' : 'ul';
      blocks.push(<ListTag key={`block-${listKey}`} className={isOrdered ? 'list-decimal pl-5 space-y-1' : 'list-disc pl-5 marker:text-[#8215F5] space-y-1'}>{items}</ListTag>);
      continue;
    }

    const paragraphLines = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !/^(#{1,3})\s+/.test(lines[index].trim()) && !/^[-*•]\s+/.test(lines[index].trim()) && !/^\d+[.)]\s+/.test(lines[index].trim()) && !lines[index].trim().startsWith('```')) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    blocks.push(<p key={`block-${index}`} className="whitespace-pre-wrap break-words">{renderInlineMarkdown(paragraphLines.join(' '), `p-${index}`)}</p>);
  }

  return <div className="space-y-2 text-[13px] leading-relaxed [&_pre]:max-w-full [&_a]:break-all">{blocks}</div>;
}

export function AiAssistantModal({
  open,
  initialTab = 'chat',
  profile,
  categories,
  items,
  events,
  conversations,
  hasMoreConversations,
  conversationsLoading,
  loadingMoreConversations,
  activeConversation,
  messages,
  hasMoreMessages,
  messagesLoading,
  loadingMoreMessages,
  chatLoading,
  chatError,
  lastFailedPrompt,
  weeklyReviewContext,
  recommendations,
  recommendationsLoading,
  recommendationsError,
  onClose,
  onSelectConversation,
  onLoadMoreConversations,
  onLoadOlderMessages,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  onClearAllHistory,
  onSendMessage,
  onApplyActionProposal,
  onCancelActionProposal,
  onClearWeeklyContext,
  onRefreshRecommendations,
  onApplyRecommendation,
  onSaveEditedRecommendation,
  onRefineRecommendation,
  onDismissRecommendation,
  onOpenInsights,
}: AiAssistantModalProps) {
  const [activeTab, setActiveTab] = useState<'chat' | 'recommendations'>(initialTab);
  const [input, setInput] = useState('');
  const [desktopHistoryOpen, setDesktopHistoryOpen] = useState(true);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  // Inline rename / delete / clear-all confirmation states (never window.confirm)
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingPrependHeightRef = useRef<number | null>(null);
  const prevLastMessageIdRef = useRef<string | null>(null);
  const prevConversationIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setMobileHistoryOpen(false);
      setConfirmClearAll(false);
      setConfirmDeleteId(null);
      setRenamingId(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (renamingId) {
          setRenamingId(null);
          return;
        }
        if (confirmDeleteId) {
          setConfirmDeleteId(null);
          return;
        }
        if (confirmClearAll) {
          setConfirmClearAll(false);
          return;
        }
        if (mobileHistoryOpen) {
          setMobileHistoryOpen(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, renamingId, confirmDeleteId, confirmClearAll, mobileHistoryOpen, onClose]);

  // Preserve scroll offset when older messages are prepended
  useLayoutEffect(() => {
    if (pendingPrependHeightRef.current === null) return;
    const container = messagesScrollRef.current;
    if (container) {
      const delta = container.scrollHeight - pendingPrependHeightRef.current;
      if (delta > 0) {
        container.scrollTop += delta;
      }
    }
    pendingPrependHeightRef.current = null;
  }, [messages]);

  // Auto-scroll to bottom only on new tail messages, conversation switch, or typing indicator
  useEffect(() => {
    if (!open || activeTab !== 'chat') return;
    const lastId = messages.length > 0 ? messages[messages.length - 1].id : null;
    const convId = activeConversation?.id ?? null;
    const switchedConv = prevConversationIdRef.current !== convId;
    const appendedTail = lastId !== prevLastMessageIdRef.current;

    prevConversationIdRef.current = convId;
    prevLastMessageIdRef.current = lastId;

    if (pendingPrependHeightRef.current !== null) return;
    if (switchedConv || appendedTail || chatLoading) {
      messagesEndRef.current?.scrollIntoView({
        behavior: switchedConv ? 'auto' : 'smooth',
      });
    }
  }, [open, activeTab, activeConversation?.id, messages, chatLoading]);

  const sendPrompt = async (rawText: string) => {
    const cleaned = rawText.trim();
    if (!cleaned || chatLoading) return;
    setInput('');
    try {
      await onSendMessage(cleaned);
    } catch {
      // Error surfaced via chatError prop
    }
  };

  const voice = useVoiceAssistant({
    language: profile.voiceLanguage || 'auto',
    captureMode: profile.voiceCaptureMode || 'auto',
    silenceTimeoutMs: 3000,
    onTranscriptReady: async (transcript) => {
      const cleaned = transcript.trim();
      if (!cleaned) return;
      setActiveTab('chat');
      setMobileHistoryOpen(false);
      await sendPrompt(cleaned);
    },
  });

  const { cancelListening } = voice;
  useEffect(() => {
    if (!open) {
      cancelListening();
    }
  }, [open, cancelListening]);

  const pendingRecs = useMemo(
    () => recommendations.filter((r) => r.status === 'pending'),
    [recommendations],
  );

  const firstName =
    profile.displayName && profile.displayName !== 'Personal'
      ? profile.displayName.split(' ')[0]
      : '';

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  const handleLoadOlder = async () => {
    const container = messagesScrollRef.current;
    if (container) {
      pendingPrependHeightRef.current = container.scrollHeight;
    }
    const added = await onLoadOlderMessages();
    if (added === 0) {
      pendingPrependHeightRef.current = null;
    }
  };

  const startRename = (conv: AiConversation) => {
    setConfirmDeleteId(null);
    setConfirmClearAll(false);
    setRenamingId(conv.id);
    setRenameDraft(conv.title);
  };

  const commitRename = async (conversationId: string) => {
    const trimmed = renameDraft.trim();
    if (!trimmed || renameBusy) {
      setRenamingId(null);
      return;
    }
    setRenameBusy(true);
    try {
      await onRenameConversation(conversationId, trimmed);
      setRenamingId(null);
    } catch {
      // Error surfaced via chatError
    } finally {
      setRenameBusy(false);
    }
  };

  const handleConfirmDelete = async (conversationId: string) => {
    if (deletingId) return;
    setDeletingId(conversationId);
    try {
      await onDeleteConversation(conversationId);
      setConfirmDeleteId(null);
    } catch {
      // Error surfaced via chatError
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmClearAll = async () => {
    if (clearingAll) return;
    setClearingAll(true);
    try {
      await onClearAllHistory();
      setConfirmClearAll(false);
      setMobileHistoryOpen(false);
    } catch {
      // Error surfaced via chatError
    } finally {
      setClearingAll(false);
    }
  };

  const handleSelectConv = (conversationId: string) => {
    setConfirmDeleteId(null);
    setConfirmClearAll(false);
    setRenamingId(null);
    setMobileHistoryOpen(false);
    void onSelectConversation(conversationId);
  };

  const handleStartNewChat = () => {
    setConfirmDeleteId(null);
    setConfirmClearAll(false);
    setRenamingId(null);
    setMobileHistoryOpen(false);
    onNewChat();
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const renderHistoryList = (isMobileOverlay: boolean) => (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3 py-2.5 border-b border-edge flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={handleStartNewChat}
          disabled={chatLoading}
          className="flex-1 h-8 px-2.5 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New chat</span>
        </button>
        {isMobileOverlay && (
          <button
            type="button"
            onClick={() => setMobileHistoryOpen(false)}
            aria-label="Close chat history"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {conversationsLoading && conversations.length === 0 ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-ink-muted">
            <Loader2 className="w-4 h-4 animate-spin text-accent-soft" />
            <span>Loading chats…</span>
          </div>
        ) : conversations.length === 0 ? (
          <div className="px-2.5 py-6 text-center space-y-1.5">
            <MessageSquare className="w-5 h-5 text-ink-faint mx-auto" />
            <p className="text-xs font-medium text-ink-soft">No saved chats yet</p>
            <p className="text-[11px] text-ink-faint leading-relaxed">
              Your conversations with Kova are saved automatically.
            </p>
          </div>
        ) : (
          <>
            {conversations.map((conv) => {
              const isActive = activeConversation?.id === conv.id;
              const isRenaming = renamingId === conv.id;
              const isConfirmingDelete = confirmDeleteId === conv.id;
              const isDeleting = deletingId === conv.id;

              if (isRenaming) {
                return (
                  <form
                    key={conv.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void commitRename(conv.id);
                    }}
                    className="rounded-xl bg-surface border border-[#8215F5]/50 p-1.5 flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      autoFocus
                      maxLength={80}
                      aria-label="Rename conversation"
                      className="flex-1 min-w-0 bg-transparent text-xs text-ink px-1.5 py-1 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={renameBusy || !renameDraft.trim()}
                      aria-label="Save title"
                      className="w-6 h-6 rounded-md bg-[#8215F5] text-white flex items-center justify-center shrink-0 disabled:opacity-40 cursor-pointer"
                    >
                      {renameBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingId(null)}
                      aria-label="Cancel rename"
                      className="w-6 h-6 rounded-md text-ink-muted hover:text-ink hover:bg-elevated flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </form>
                );
              }

              if (isConfirmingDelete) {
                return (
                  <div
                    key={conv.id}
                    className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-2.5 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="text-[11px] font-medium text-rose-400 truncate">
                      Delete this chat?
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleConfirmDelete(conv.id)}
                        className="h-6 px-2 rounded-md bg-rose-500 hover:bg-rose-600 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <span>Delete</span>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-6 px-1.5 rounded-md text-[11px] text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={conv.id}
                  className={`group rounded-xl border transition-colors ${
                    isActive
                      ? 'bg-[#8215F5]/14 border-[#8215F5]/35'
                      : 'bg-transparent border-transparent hover:bg-surface hover:border-edge'
                  }`}
                >
                  <div className="flex items-start gap-1.5 px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => handleSelectConv(conv.id)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <p
                        className={`text-xs font-medium truncate leading-snug ${
                          isActive ? 'text-ink' : 'text-ink-soft group-hover:text-ink'
                        }`}
                      >
                        {conv.title}
                      </p>
                      <p className="text-[10px] text-ink-faint mt-0.5 tabular-nums">
                        {formatRelativeTimestamp(conv.lastMessageAt)}
                      </p>
                    </button>

                    <div
                      className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                        isActive ? 'opacity-100' : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => startRename(conv)}
                        aria-label={`Rename ${conv.title}`}
                        title="Rename chat"
                        className="w-6 h-6 rounded-md text-ink-muted hover:text-ink hover:bg-elevated flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(null);
                          setConfirmClearAll(false);
                          setConfirmDeleteId(conv.id);
                        }}
                        aria-label={`Delete ${conv.title}`}
                        title="Delete chat"
                        className="w-6 h-6 rounded-md text-ink-muted hover:text-rose-400 hover:bg-elevated flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {hasMoreConversations && (
              <button
                type="button"
                disabled={loadingMoreConversations}
                onClick={() => void onLoadMoreConversations()}
                className="w-full mt-1 h-8 rounded-lg bg-surface hover:bg-elevated border border-edge text-[11px] font-medium text-ink-muted hover:text-ink inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {loadingMoreConversations ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <span>Load more chats</span>
                )}
              </button>
            )}
          </>
        )}
      </div>

      {/* Clear all history footer */}
      {conversations.length > 0 && (
        <div className="px-2.5 py-2 border-t border-edge shrink-0">
          {confirmClearAll ? (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2 space-y-1.5">
              <p className="text-[11px] text-rose-400 font-medium">
                Delete all {conversations.length}
                {hasMoreConversations ? '+' : ''} saved chats?
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => void handleConfirmClearAll()}
                  className="flex-1 h-7 rounded-md bg-rose-500 hover:bg-rose-600 text-white text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {clearingAll ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Clear all'}
                </button>
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => setConfirmClearAll(false)}
                  className="h-7 px-2.5 rounded-md bg-surface hover:bg-elevated border border-edge text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteId(null);
                setRenamingId(null);
                setConfirmClearAll(true);
              }}
              className="w-full h-8 px-2.5 rounded-lg text-[11px] text-ink-muted hover:text-rose-400 hover:bg-elevated inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear all history</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  const expandForHistory = activeTab === 'chat' && desktopHistoryOpen;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end lg:items-stretch lg:justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Kova AI Assistant"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${
          expandForHistory ? 'md:max-w-[720px] lg:max-w-[740px]' : 'lg:max-w-[480px]'
        } h-[92dvh] lg:h-full bg-canvas border-t lg:border-t-0 lg:border-l border-edge-strong rounded-t-3xl lg:rounded-none lg:rounded-l-3xl shadow-2xl flex flex-col overflow-hidden transition-[max-width] duration-200`}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-edge bg-surface/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#8215F5]/16 border border-[#8215F5]/35 text-accent-soft flex items-center justify-center shrink-0">
              <KovaAiIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-ink leading-tight">
                Kova AI
              </h2>
              <p className="text-[11px] text-ink-muted truncate">
                Personal Assistant · English, Hindi &amp; Hinglish
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenInsights}
              className="h-8 px-2.5 rounded-lg bg-elevated hover:bg-tint border border-edge text-xs font-medium text-ink-soft hover:text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Open Productivity Insights"
            >
              <BarChart3 className="w-3.5 h-3.5 text-accent-soft" />
              <span>Insights</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Kova AI Assistant"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-navigation: Chat | Suggestions + History & New Chat controls */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-edge bg-surface/40 flex items-center justify-between gap-2 shrink-0">
          <div className="inline-flex p-1 rounded-xl bg-surface border border-edge">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`h-8 px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'chat'
                  ? 'bg-[#8215F5] text-white'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileHistoryOpen(false);
                setActiveTab('recommendations');
              }}
              className={`h-8 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'recommendations'
                  ? 'bg-[#8215F5] text-white'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <span>Suggestions</span>
              {pendingRecs.length > 0 && (
                <span
                  className={`text-[11px] font-semibold tabular-nums ${
                    activeTab === 'recommendations' ? 'text-white/90' : 'text-accent-soft'
                  }`}
                >
                  {pendingRecs.length}
                </span>
              )}
            </button>
          </div>

          {activeTab === 'chat' && (
            <div className="flex items-center gap-1.5">
              {/* Mobile history drawer toggle */}
              <button
                type="button"
                onClick={() => setMobileHistoryOpen((v) => !v)}
                aria-label="Toggle chat history"
                className={`md:hidden h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  mobileHistoryOpen
                    ? 'bg-[#8215F5]/16 border-[#8215F5]/40 text-accent-soft'
                    : 'bg-surface hover:bg-elevated border-edge text-ink-soft hover:text-ink'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>History</span>
                {conversations.length > 0 && (
                  <span className="text-[11px] text-ink-faint tabular-nums">
                    {conversations.length}
                    {hasMoreConversations ? '+' : ''}
                  </span>
                )}
              </button>

              {/* Desktop history rail toggle */}
              <button
                type="button"
                onClick={() => setDesktopHistoryOpen((v) => !v)}
                aria-label={desktopHistoryOpen ? 'Hide chat history' : 'Show chat history'}
                title={desktopHistoryOpen ? 'Hide chat history' : 'Show chat history'}
                className={`hidden md:inline-flex h-8 px-2.5 rounded-lg border text-xs font-medium items-center gap-1.5 transition-colors cursor-pointer ${
                  desktopHistoryOpen
                    ? 'bg-[#8215F5]/16 border-[#8215F5]/40 text-accent-soft'
                    : 'bg-surface hover:bg-elevated border-edge text-ink-soft hover:text-ink'
                }`}
              >
                <PanelLeft className="w-3.5 h-3.5" />
                <span>History</span>
              </button>

              <button
                type="button"
                onClick={handleStartNewChat}
                disabled={chatLoading}
                title="Start a new chat"
                className="h-8 px-2.5 rounded-lg bg-surface hover:bg-elevated border border-edge text-xs font-medium text-ink-soft hover:text-ink inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5 text-accent-soft" />
                <span className="hidden sm:inline">New</span>
              </button>
            </div>
          )}

          {activeTab === 'recommendations' && (
            <button
              type="button"
              disabled={recommendationsLoading}
              onClick={() => void onRefreshRecommendations()}
              className="h-8 px-3 rounded-lg bg-surface hover:bg-elevated border border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {recommendationsLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-soft" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-accent-soft" />
              )}
              <span>Analyze</span>
            </button>
          )}
        </div>

        {/* CHAT TAB */}
        {activeTab === 'chat' && (
          <div className="relative flex-1 flex min-h-0 overflow-hidden">
            {/* Desktop persistent sidebar rail */}
            {desktopHistoryOpen && (
              <aside
                aria-label="Conversation history"
                className="hidden md:flex w-[236px] shrink-0 border-r border-edge bg-surface/40 flex-col min-h-0"
              >
                {renderHistoryList(false)}
              </aside>
            )}

            {/* Mobile slide-over history panel */}
            {mobileHistoryOpen && (
              <aside
                aria-label="Conversation history"
                className="md:hidden absolute inset-0 z-20 bg-canvas flex flex-col min-h-0"
              >
                {renderHistoryList(true)}
              </aside>
            )}

            {/* Active chat column */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0">
              {/* Active conversation compact title bar */}
              {activeConversation && (
                <div className="px-4 sm:px-5 py-2 border-b border-edge/70 bg-surface/20 flex items-center justify-between gap-2 shrink-0">
                  <div className="min-w-0 flex items-center gap-2">
                    <MessageSquare className="w-3.5 h-3.5 text-accent-soft shrink-0" />
                    <p className="text-xs font-medium text-ink truncate">
                      {activeConversation.title}
                    </p>
                  </div>
                  <span className="text-[11px] text-ink-faint shrink-0 tabular-nums">
                    {formatRelativeTimestamp(activeConversation.lastMessageAt)}
                  </span>
                </div>
              )}

              <div
                ref={messagesScrollRef}
                className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4"
              >
                {weeklyReviewContext && (
                  <div className="rounded-xl bg-[#8215F5]/10 border border-[#8215F5]/30 px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-accent-soft uppercase tracking-wider">
                        Weekly Review context active
                      </p>
                      <p className="text-xs text-ink-muted truncate">
                        Ask follow-up questions about your weekly review.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onClearWeeklyContext}
                      aria-label="Clear weekly review context"
                      className="w-6 h-6 rounded-md flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {messagesLoading ? (
                  <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-xs text-ink-muted">
                    <Loader2 className="w-5 h-5 animate-spin text-accent-soft" />
                    <span>Loading conversation…</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="space-y-5 pt-2">
                    <div className="rounded-2xl bg-surface border border-edge p-4 space-y-2">
                      <p className="text-sm font-medium text-ink">
                        Hi{firstName ? `, ${firstName}` : ''}
                      </p>
                      <p className="text-xs sm:text-[13px] text-ink-muted leading-relaxed">
                        I have context on your {items.length} saved item
                        {items.length === 1 ? '' : 's'}, {events.length} event
                        {events.length === 1 ? '' : 's'}, and {categories.length} categor
                        {categories.length === 1 ? 'y' : 'ies'}. Ask questions or tell me to
                        create, edit, or delete records — I’ll always show a preview for your
                        approval first.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
                        Suggested questions
                      </p>
                      <div className="grid grid-cols-1 gap-2">
                        {SUGGESTED_QUESTIONS.map((q) => (
                          <button
                            key={q}
                            type="button"
                            disabled={chatLoading}
                            onClick={() => void sendPrompt(q)}
                            className="text-left rounded-xl bg-surface hover:bg-elevated border border-edge hover:border-edge-strong px-3.5 py-2.5 text-xs sm:text-[13px] text-ink-soft hover:text-ink transition-colors cursor-pointer"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {hasMoreMessages && (
                      <div className="flex justify-center pb-1">
                        <button
                          type="button"
                          disabled={loadingMoreMessages}
                          onClick={() => void handleLoadOlder()}
                          className="h-7 px-3 rounded-lg bg-surface hover:bg-elevated border border-edge text-[11px] font-medium text-ink-muted hover:text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {loadingMoreMessages ? (
                            <Loader2 className="w-3 h-3 animate-spin text-accent-soft" />
                          ) : (
                            <ChevronUp className="w-3.5 h-3.5 text-accent-soft" />
                          )}
                          <span>
                            {loadingMoreMessages ? 'Loading older…' : 'Load older messages'}
                          </span>
                        </button>
                      </div>
                    )}

                    {activeConversation?.summary && (
                      <div className="rounded-lg bg-surface/60 border border-edge/80 px-3 py-1.5 text-[11px] text-ink-faint flex items-center gap-1.5">
                        <Sparkles className="w-3 h-3 text-accent-soft shrink-0" />
                        <span>
                          Earlier turns in this chat are summarized automatically for faster
                          context.
                        </span>
                      </div>
                    )}

                    {messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        {msg.role === 'user' ? (
                          <div className="max-w-[88%] rounded-2xl rounded-br-md px-3.5 py-2.5 bg-[#8215F5] text-white">
                            <p className="text-[13px] leading-relaxed whitespace-pre-wrap">
                              {msg.content}
                            </p>
                          </div>
                        ) : (
                          <div className="w-full max-w-[92%] space-y-1">
                            <div className="inline-block max-w-full rounded-2xl rounded-bl-md px-3.5 py-2.5 bg-surface border border-edge text-ink">
                              {renderFormattedReply(msg.content)}
                            </div>
                            {msg.actionProposal && (
                              <AiActionApprovalCard
                                proposal={msg.actionProposal}
                                status={msg.proposalStatus || 'pending'}
                                executionOutcome={msg.executionOutcome}
                                onApply={(approvedActionIds) =>
                                  onApplyActionProposal(
                                    msg.id,
                                    msg.actionProposal!,
                                    approvedActionIds,
                                  )
                                }
                                onCancel={() =>
                                  onCancelActionProposal(msg.id, msg.actionProposal!)
                                }
                              />
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {chatLoading && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl rounded-bl-md bg-surface border border-edge px-3.5 py-2.5 inline-flex items-center gap-2 text-xs text-ink-muted">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-soft" />
                      <span>Thinking with your workspace context…</span>
                    </div>
                  </div>
                )}

                {chatError && (
                  <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <p className="text-xs text-rose-500 dark:text-rose-400">{chatError}</p>
                    {lastFailedPrompt && (
                      <button
                        type="button"
                        disabled={chatLoading}
                        onClick={() => void sendPrompt(lastFailedPrompt)}
                        className="text-xs font-medium text-ink hover:underline shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Continuous Voice Recorder status bar */}
              {(voice.stage !== 'idle' || voice.error) && (
                <div className="px-4 sm:px-5 py-2 border-t border-edge bg-surface/95 shrink-0">
                  <VoiceRecorderBar
                    stage={voice.stage}
                    liveTranscript={voice.liveTranscript}
                    audioLevel={voice.audioLevel}
                    elapsedSeconds={voice.elapsedSeconds}
                    activeEngine={voice.activeEngine}
                    error={voice.error}
                    onStop={voice.stopListening}
                    onCancel={voice.cancelListening}
                    onRetry={() => void voice.startListening()}
                    onDismissError={voice.dismissError}
                  />
                </div>
              )}

              {/* Composer */}
              <form
                onSubmit={handleSubmit}
                className="px-4 py-3 border-t border-edge bg-surface/90 shrink-0"
              >
                <div className="flex items-center gap-2 rounded-2xl bg-canvas border border-edge-strong focus-within:border-[#8215F5]/70 px-2.5 py-1.5 transition-colors">
                  <input
                    ref={inputRef}
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    disabled={chatLoading}
                    placeholder="Ask or command Kova (e.g. create task, event, edit, delete)…"
                    className="flex-1 min-w-0 bg-transparent text-sm text-ink placeholder:text-ink-faint focus:outline-none px-1.5 h-9"
                  />

                  {voice.isVoiceSupported && (
                    <button
                      type="button"
                      disabled={chatLoading || voice.isBusy}
                      onClick={() => {
                        if (voice.isListening) {
                          voice.stopListening();
                        } else {
                          void voice.startListening();
                        }
                      }}
                      aria-label={voice.isListening ? 'Stop voice input' : 'Speak to Kova AI'}
                      title={
                        voice.isListening
                          ? 'Stop listening and send'
                          : 'Speak continuously in English, Hindi, or Hinglish'
                      }
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        voice.isListening
                          ? 'bg-rose-500 text-white'
                          : 'bg-surface hover:bg-elevated border border-edge text-accent-soft'
                      }`}
                    >
                      {voice.isListening ? (
                        <MicOff className="w-4 h-4" />
                      ) : (
                        <Mic className="w-4 h-4" />
                      )}
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={chatLoading || !input.trim()}
                    aria-label="Send message"
                    className="w-9 h-9 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    {chatLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* RECOMMENDATIONS TAB */}
        {activeTab === 'recommendations' && (
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            <p className="text-xs text-ink-muted leading-relaxed">
              Kova scans your categories, overdue items, duplicates, and habits to propose helpful
              cleanup. Nothing changes until you click Apply.
            </p>

            {recommendationsError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400">
                {recommendationsError}
              </div>
            )}

            {recommendationsLoading && pendingRecs.length === 0 ? (
              <div className="rounded-2xl bg-surface border border-edge p-6 text-center space-y-2.5">
                <Loader2 className="w-5 h-5 animate-spin text-accent-soft mx-auto" />
                <p className="text-sm font-medium text-ink">Analyzing your workspace…</p>
                <p className="text-xs text-ink-muted">
                  Checking categories, tasks, ideas, and overdue items.
                </p>
              </div>
            ) : pendingRecs.length === 0 ? (
              <div className="rounded-2xl bg-surface border border-edge p-6 text-center space-y-3">
                <div className="w-10 h-10 rounded-xl bg-[#8215F5]/14 text-accent-soft flex items-center justify-center mx-auto">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-ink">No pending suggestions</p>
                  <p className="text-xs text-ink-muted leading-relaxed">
                    Run a fresh scan anytime to find overlapping categories, duplicates, or overdue
                    bottlenecks.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={recommendationsLoading}
                  onClick={() => void onRefreshRecommendations()}
                  className="h-9 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Analyze Workspace
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {pendingRecs.map((rec) => (
                  <RecommendationCard
                    key={rec.id}
                    recommendation={rec}
                    categories={categories}
                    items={items}
                    timezone={profile.timezone || 'Asia/Kolkata'}
                    onApply={onApplyRecommendation}
                    onSaveEdited={onSaveEditedRecommendation}
                    onRefineWithAi={onRefineRecommendation}
                    onDismiss={onDismissRecommendation}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
