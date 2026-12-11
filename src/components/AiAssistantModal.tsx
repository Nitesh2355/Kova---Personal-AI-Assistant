import {
  BarChart3,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useVoiceAssistant } from '../hooks/useVoiceAssistant.ts';
import type {
  AiChatMessage,
  AiRecommendation,
  Category,
  Item,
  Profile,
} from '../shared/types.ts';
import { KovaAiIcon } from './NavIcons.tsx';
import { RecommendationCard } from './RecommendationCard.tsx';

interface AiAssistantModalProps {
  open: boolean;
  initialTab?: 'chat' | 'recommendations';
  profile: Profile;
  categories: Category[];
  items: Item[];
  messages: AiChatMessage[];
  chatLoading: boolean;
  chatError: string | null;
  weeklyReviewContext: string | null;
  recommendations: AiRecommendation[];
  recommendationsLoading: boolean;
  recommendationsError: string | null;
  onClose: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onClearChat: () => void;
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
  'How productive was I this week?',
  'What tasks are overdue?',
  'Find all my YouTube-related ideas',
  'Which category has the most pending tasks?',
  'What should I focus on tomorrow?',
  'Suggest improvements to my weekly workflow',
];

function renderFormattedReply(content: string) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[#8215F5] shrink-0 mt-1.5"
              />
              <span className="flex-1">{bulletMatch[1]}</span>
            </div>
          );
        }
        return <p key={idx}>{line}</p>;
      })}
    </div>
  );
}

export function AiAssistantModal({
  open,
  initialTab = 'chat',
  profile,
  categories,
  items,
  messages,
  chatLoading,
  chatError,
  weeklyReviewContext,
  recommendations,
  recommendationsLoading,
  recommendationsError,
  onClose,
  onSendMessage,
  onClearChat,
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
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open && activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, activeTab, messages.length, chatLoading]);

  const sendPrompt = async (rawText: string) => {
    const cleaned = rawText.trim();
    if (!cleaned || chatLoading) return;
    setInput('');
    setLastFailedPrompt(cleaned);
    try {
      await onSendMessage(cleaned);
      setLastFailedPrompt(null);
    } catch {
      // Error surfaced via chatError prop
    }
  };

  const voice = useVoiceAssistant({
    language: profile.voiceLanguage || 'auto',
    captureMode: profile.voiceCaptureMode || 'auto',
    onTranscriptReady: async (transcript) => {
      const cleaned = transcript.trim();
      if (!cleaned) return;
      setActiveTab('chat');
      await sendPrompt(cleaned);
    },
  });

  useEffect(() => {
    if (!open && (voice.isListening || voice.isBusy)) {
      voice.cancelListening();
    }
  }, [open, voice]);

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
      <div className="w-full lg:max-w-[480px] h-[90dvh] lg:h-full bg-canvas border-t lg:border-t-0 lg:border-l border-edge-strong rounded-t-3xl lg:rounded-none lg:rounded-l-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-edge bg-surface/80 flex items-center justify-between gap-3 shrink-0">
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

        {/* Sub-navigation: Chat | Suggestions */}
        <div className="px-5 py-2.5 border-b border-edge bg-surface/40 flex items-center justify-between gap-2 shrink-0">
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
              onClick={() => setActiveTab('recommendations')}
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

          {activeTab === 'chat' && messages.length > 0 && (
            <button
              type="button"
              onClick={onClearChat}
              className="h-8 px-2.5 rounded-lg text-[11px] text-ink-muted hover:text-ink hover:bg-elevated inline-flex items-center gap-1 transition-colors cursor-pointer"
              title="Clear conversation"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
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
          <>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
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

              {messages.length === 0 ? (
                <div className="space-y-5 pt-2">
                  <div className="rounded-2xl bg-surface border border-edge p-4 space-y-2">
                    <p className="text-sm font-medium text-ink">
                      Hi{firstName ? `, ${firstName}` : ''}
                    </p>
                    <p className="text-xs sm:text-[13px] text-ink-muted leading-relaxed">
                      I have context on your {items.length} saved item
                      {items.length === 1 ? '' : 's'} across {categories.length} categor
                      {categories.length === 1 ? 'y' : 'ies'}. Ask about your week, overdue tasks,
                      ideas, or workflow improvements.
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
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 ${
                          msg.role === 'user'
                            ? 'bg-[#8215F5] text-white rounded-br-md'
                            : 'bg-surface border border-edge text-ink rounded-bl-md'
                        }`}
                      >
                        {msg.role === 'user' ? (
                          <p className="text-[13px] leading-relaxed whitespace-pre-wrap">
                            {msg.content}
                          </p>
                        ) : (
                          renderFormattedReply(msg.content)
                        )}
                      </div>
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
                      onClick={() => void sendPrompt(lastFailedPrompt)}
                      className="text-xs font-medium text-ink hover:underline shrink-0 cursor-pointer"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Voice status strip */}
            {(voice.isListening || voice.isBusy || voice.error) && (
              <div className="px-5 py-2 border-t border-edge bg-surface/90 text-xs flex items-center justify-between gap-2">
                {voice.error ? (
                  <p className="text-rose-500 dark:text-rose-400 truncate">{voice.error}</p>
                ) : voice.isBusy ? (
                  <span className="inline-flex items-center gap-2 text-accent-soft">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Transcribing voice…</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-2 text-accent-soft truncate">
                    <span className="w-2 h-2 rounded-full bg-[#8215F5] animate-pulse shrink-0" />
                    <span className="truncate">
                      {voice.liveTranscript || 'Listening… tap mic again when done'}
                    </span>
                  </span>
                )}
                {(voice.isListening || voice.error) && (
                  <button
                    type="button"
                    onClick={() => {
                      voice.cancelListening();
                      voice.setError(null);
                    }}
                    className="text-ink-muted hover:text-ink shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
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
                  placeholder="Ask about your tasks, ideas, or week…"
                  className="flex-1 min-w-0 bg-transparent text-sm text-ink placeholder:text-ink-faint focus:outline-none px-1.5 h-9"
                />

                {voice.isVoiceSupported && (
                  <button
                    type="button"
                    disabled={chatLoading || voice.isBusy}
                    onClick={() => void voice.startListening()}
                    aria-label={voice.isListening ? 'Stop voice input' : 'Speak to Kova AI'}
                    title={
                      voice.isListening
                        ? 'Stop listening'
                        : 'Speak in English, Hindi, or Hinglish'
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
          </>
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
