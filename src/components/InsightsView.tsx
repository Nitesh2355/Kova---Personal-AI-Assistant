import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Flame,
  Lightbulb,
  Loader2,
  MessageSquare,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { computeHabitStats } from '../lib/productivity.ts';
import type {
  AiRecommendation,
  Category,
  Habit,
  HabitLog,
  Item,
  ProductivityMetrics,
  Profile,
  WeeklyReviewReport,
} from '../shared/types.ts';
import { KovaAiIcon } from './NavIcons.tsx';
import { RecommendationCard } from './RecommendationCard.tsx';

export type InsightsSection = 'productivity' | 'recommendations' | 'review' | 'habits';

interface InsightsViewProps {
  initialSection?: InsightsSection;
  profile: Profile;
  categories: Category[];
  items: Item[];
  habits: Habit[];
  habitLogs: HabitLog[];
  productivity: ProductivityMetrics;
  recommendations: AiRecommendation[];
  recommendationsLoading: boolean;
  recommendationsError: string | null;
  weeklyReview: WeeklyReviewReport | null;
  weeklyReviewLoading: boolean;
  weeklyReviewError: string | null;
  cloudTablesReady: boolean;
  onRefreshRecommendations: () => Promise<void>;
  onApplyRecommendation: (rec: AiRecommendation) => Promise<void>;
  onSaveEditedRecommendation: (rec: AiRecommendation) => Promise<void>;
  onRefineRecommendation: (
    rec: AiRecommendation,
    instruction: string,
  ) => Promise<{ recommendation: AiRecommendation; assistantNote: string }>;
  onDismissRecommendation: (rec: AiRecommendation) => Promise<void>;
  onGenerateWeeklyReview: () => Promise<void>;
  onAskAboutWeeklyReview: (review: WeeklyReviewReport) => void;
  onOpenAiAssistant: (tab?: 'chat' | 'recommendations') => void;
  onCreateHabit: (payload: {
    name: string;
    targetDaysPerWeek: number;
    color: string;
  }) => Promise<void>;
  onUpdateHabit: (
    habitId: string,
    patch: { name?: string; targetDaysPerWeek?: number; color?: string; active?: boolean },
  ) => Promise<void>;
  onDeleteHabit: (habitId: string) => Promise<void>;
  onToggleHabitToday: (habitId: string) => Promise<void>;
  onNotify: (title: string, subtitle?: string) => void;
}

const HABIT_COLORS = ['#8215F5', '#10B981', '#3B82F6', '#F59E0B', '#EC4899', '#14B8A6'];

const HABIT_PRESETS = [
  { name: 'Gym', targetDaysPerWeek: 4, color: '#10B981' },
  { name: 'Reading', targetDaysPerWeek: 5, color: '#3B82F6' },
  { name: 'Learning', targetDaysPerWeek: 5, color: '#8215F5' },
  { name: 'Daily planning', targetDaysPerWeek: 6, color: '#F59E0B' },
  { name: 'Content creation', targetDaysPerWeek: 4, color: '#EC4899' },
];

const OPTIONAL_SQL_SNIPPET = `-- Run in Supabase SQL Editor to sync Habits & AI Recommendations across devices
CREATE TABLE IF NOT EXISTS public.habits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_days_per_week INTEGER NOT NULL DEFAULT 5 CHECK (target_days_per_week BETWEEN 1 AND 7),
  color TEXT NOT NULL DEFAULT '#8215F5',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.habit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  habit_id UUID NOT NULL REFERENCES public.habits(id) ON DELETE CASCADE,
  logged_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (habit_id, logged_date)
);
CREATE TABLE IF NOT EXISTS public.ai_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('category', 'task', 'organization', 'productivity', 'growth')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  expected_benefit TEXT NOT NULL DEFAULT '',
  proposed_changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_destructive BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
  applied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.habits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_recommendations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "habits_own_all" ON public.habits FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "habit_logs_own_all" ON public.habit_logs FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "ai_recommendations_own_all" ON public.ai_recommendations FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);`;

function ScoreRing({ score }: { score: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference * (1 - clamped / 100);

  return (
    <div className="relative w-28 h-28 flex items-center justify-center shrink-0">
      <svg className="w-28 h-28 -rotate-90" viewBox="0 0 104 104" aria-hidden="true">
        <circle
          cx="52"
          cy="52"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="8"
          className="text-edge-strong"
        />
        <circle
          cx="52"
          cy="52"
          r={radius}
          fill="none"
          stroke="#8215F5"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-2xl font-semibold text-ink tabular-nums">
          {clamped}
        </span>
        <span className="text-[10px] uppercase tracking-wider text-ink-muted">/ 100</span>
      </div>
    </div>
  );
}

export function InsightsView({
  initialSection = 'productivity',
  profile,
  categories,
  items,
  habits,
  habitLogs,
  productivity,
  recommendations,
  recommendationsLoading,
  recommendationsError,
  weeklyReview,
  weeklyReviewLoading,
  weeklyReviewError,
  cloudTablesReady,
  onRefreshRecommendations,
  onApplyRecommendation,
  onSaveEditedRecommendation,
  onRefineRecommendation,
  onDismissRecommendation,
  onGenerateWeeklyReview,
  onAskAboutWeeklyReview,
  onOpenAiAssistant,
  onCreateHabit,
  onUpdateHabit,
  onDeleteHabit,
  onToggleHabitToday,
  onNotify,
}: InsightsViewProps) {
  const [section, setSection] = useState<InsightsSection>(initialSection);
  const [showRecHistory, setShowRecHistory] = useState(false);

  // Habit creation & editing state
  const [showAddHabit, setShowAddHabit] = useState(false);
  const [newHabitName, setNewHabitName] = useState('');
  const [newHabitTarget, setNewHabitTarget] = useState(5);
  const [newHabitColor, setNewHabitColor] = useState(HABIT_COLORS[0]);
  const [habitSubmitting, setHabitSubmitting] = useState(false);
  const [editingHabitId, setEditingHabitId] = useState<string | null>(null);
  const [editHabitName, setEditHabitName] = useState('');
  const [editHabitTarget, setEditHabitTarget] = useState(5);
  const [editHabitColor, setEditHabitColor] = useState(HABIT_COLORS[0]);
  const [confirmDeleteHabitId, setConfirmDeleteHabitId] = useState<string | null>(null);

  const tz = profile.timezone || 'Asia/Kolkata';

  const pendingRecs = useMemo(
    () => recommendations.filter((r) => r.status === 'pending'),
    [recommendations],
  );
  const historyRecs = useMemo(
    () => recommendations.filter((r) => r.status !== 'pending'),
    [recommendations],
  );

  const maxDailyTotal = useMemo(() => {
    return Math.max(
      1,
      ...productivity.last7Days.map((d) => d.completed + d.habitsDone),
    );
  }, [productivity.last7Days]);

  const handleCreateHabitSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newHabitName.trim();
    if (!cleaned || habitSubmitting) return;
    setHabitSubmitting(true);
    try {
      await onCreateHabit({
        name: cleaned,
        targetDaysPerWeek: newHabitTarget,
        color: newHabitColor,
      });
      setNewHabitName('');
      setNewHabitTarget(5);
      setShowAddHabit(false);
    } finally {
      setHabitSubmitting(false);
    }
  };

  const handleQuickPresetHabit = async (preset: (typeof HABIT_PRESETS)[number]) => {
    if (habitSubmitting) return;
    setHabitSubmitting(true);
    try {
      await onCreateHabit(preset);
    } finally {
      setHabitSubmitting(false);
    }
  };

  const startEditHabit = (habit: Habit) => {
    setEditingHabitId(habit.id);
    setEditHabitName(habit.name);
    setEditHabitTarget(habit.targetDaysPerWeek);
    setEditHabitColor(habit.color);
    setConfirmDeleteHabitId(null);
  };

  const handleSaveEditHabit = async (habitId: string) => {
    const cleaned = editHabitName.trim();
    if (!cleaned) return;
    await onUpdateHabit(habitId, {
      name: cleaned,
      targetDaysPerWeek: editHabitTarget,
      color: editHabitColor,
    });
    setEditingHabitId(null);
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(OPTIONAL_SQL_SNIPPET);
      onNotify('SQL copied', 'Paste into Supabase SQL Editor to enable cloud sync.');
    } catch {
      onNotify('Copy failed', 'You can also find this SQL in supabase/schema.sql.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Insights
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Productivity score, proactive suggestions, weekly reviews, and daily habits.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenAiAssistant('chat')}
          className="h-10 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-sm font-medium inline-flex items-center justify-center gap-2 self-start sm:self-auto transition-colors cursor-pointer"
        >
          <KovaAiIcon className="w-4 h-4" />
          <span>Ask Kova AI</span>
        </button>
      </div>

      {/* Section tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-edge">
        {(
          [
            { id: 'productivity', label: 'Productivity' },
            { id: 'recommendations', label: 'Suggestions', badge: pendingRecs.length },
            { id: 'review', label: 'Weekly Review' },
            { id: 'habits', label: 'Habits', badge: habits.filter((h) => h.active).length },
          ] as Array<{ id: InsightsSection; label: string; badge?: number }>
        ).map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`h-9 px-3.5 rounded-xl text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-[#8215F5]/16 text-accent-soft'
                  : 'text-ink-muted hover:text-ink hover:bg-tint'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className="text-[11px] font-semibold tabular-nums opacity-85">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* 1. PRODUCTIVITY SCORE SECTION                                         */}
      {/* ===================================================================== */}
      {section === 'productivity' && (
        <div className="space-y-6">
          {!productivity.hasEnoughData ? (
            <section className="rounded-3xl bg-surface border border-edge p-6 sm:p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#8215F5]/14 text-accent-soft flex items-center justify-center mx-auto">
                <Target className="w-6 h-6" />
              </div>
              <h2 className="font-display text-lg font-semibold text-ink">Not enough data yet</h2>
              <p className="text-sm text-ink-muted max-w-md mx-auto leading-relaxed">
                {productivity.explanation}
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-4 text-xs text-ink-muted tabular-nums">
                <span>
                  <strong className="text-ink">{productivity.completedTotal}</strong> completed
                </span>
                <span>·</span>
                <span>
                  <strong className="text-ink">{productivity.pendingTasks}</strong> pending tasks
                </span>
                <span>·</span>
                <span>
                  <strong className="text-ink">{productivity.ideasAndNotesCount}</strong> ideas &amp;
                  notes
                </span>
              </div>
            </section>
          ) : (
            <>
              {/* Hero Score + Period Breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <section className="lg:col-span-7 rounded-3xl bg-surface border border-edge p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center gap-5">
                  <ScoreRing score={productivity.overallScore ?? 0} />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-lg font-semibold text-ink">
                        Productivity Score
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium ${
                          productivity.trendDirection === 'up'
                            ? 'text-emerald-500 dark:text-emerald-400'
                            : productivity.trendDirection === 'down'
                              ? 'text-amber-500 dark:text-amber-400'
                              : 'text-ink-muted'
                        }`}
                      >
                        {productivity.trendDirection === 'up' && (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        )}
                        {productivity.trendDirection === 'down' && (
                          <ArrowDownRight className="w-3.5 h-3.5" />
                        )}
                        {productivity.trendDirection === 'steady' && (
                          <Minus className="w-3.5 h-3.5" />
                        )}
                        {productivity.trendLabel}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-ink-muted leading-relaxed">
                      {productivity.explanation}
                    </p>
                    <div className="pt-1 flex flex-wrap items-center gap-4 text-xs text-ink-muted tabular-nums">
                      <span>
                        <strong className="text-ink">{productivity.completedThisWeek}</strong> done
                        this week
                      </span>
                      <span>·</span>
                      <span>
                        <strong className="text-ink">{productivity.pendingTasks}</strong> pending
                      </span>
                      <span>·</span>
                      <span>
                        <strong
                          className={
                            productivity.overdueTasks > 0
                              ? 'text-rose-500 dark:text-rose-400'
                              : 'text-ink'
                          }
                        >
                          {productivity.overdueTasks}
                        </strong>{' '}
                        overdue
                      </span>
                      <span>·</span>
                      <span>
                        <strong className="text-accent-soft">{productivity.activeDaysLast7}/7</strong>{' '}
                        active days
                      </span>
                    </div>
                  </div>
                </section>

                {/* Today / Weekly / Monthly */}
                <section className="lg:col-span-5 grid grid-cols-3 gap-3">
                  {[
                    {
                      label: 'Today',
                      value: productivity.todayScore,
                      sub: `${productivity.completedToday} done`,
                    },
                    {
                      label: 'Weekly',
                      value: productivity.weeklyScore,
                      sub: `${productivity.activeDaysLast7}/7 days`,
                    },
                    {
                      label: 'Monthly',
                      value: productivity.monthlyScore,
                      sub: `${productivity.completedThisMonth} done`,
                    },
                  ].map((card) => (
                    <div
                      key={card.label}
                      className="rounded-2xl bg-surface border border-edge p-4 flex flex-col justify-between"
                    >
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        {card.label}
                      </span>
                      <div className="mt-3">
                        <p className="font-display text-2xl font-semibold text-ink tabular-nums">
                          {card.value !== null ? card.value : '--'}
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">{card.sub}</p>
                      </div>
                    </div>
                  ))}
                </section>
              </div>

              {/* 7-day trend & Score calculation breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* 7-day activity bars */}
                <section className="lg:col-span-5 rounded-3xl bg-surface border border-edge p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      Last 7 Days Activity
                    </h3>
                    <span className="text-[11px] text-ink-muted">Tasks &amp; Habits</span>
                  </div>

                  <div className="grid grid-cols-7 gap-2 items-end h-36 pt-2">
                    {productivity.last7Days.map((day) => {
                      const total = day.completed + day.habitsDone;
                      const heightPct = total > 0 ? Math.max(14, (total / maxDailyTotal) * 100) : 6;
                      return (
                        <div key={day.date} className="flex flex-col items-center gap-2 h-full">
                          <div className="flex-1 w-full flex flex-col items-center justify-end">
                            <span className="text-[10px] text-ink-muted tabular-nums mb-1">
                              {total > 0 ? total : ''}
                            </span>
                            <div
                              title={`${day.date}: ${day.completed} tasks, ${day.habitsDone} habits`}
                              className={`w-full max-w-[26px] rounded-t-lg transition-all ${
                                total > 0 ? 'bg-[#8215F5]' : 'bg-edge'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="text-[11px] text-ink-muted">{day.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* How score is calculated */}
                <section className="lg:col-span-7 rounded-3xl bg-surface border border-edge p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      How your score is calculated
                    </h3>
                    <span className="text-[11px] text-ink-faint">Real recorded data only</span>
                  </div>

                  <div className="space-y-3.5">
                    {productivity.factors.map((factor) => (
                      <div key={factor.label} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-ink">
                            {factor.label}{' '}
                            <span className="text-ink-faint font-normal">({factor.weight}%)</span>
                          </span>
                          <span className="font-semibold text-accent-soft tabular-nums">
                            {factor.valueLabel}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#8215F5] transition-all duration-300"
                            style={{ width: `${Math.max(3, factor.score)}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-ink-muted">{factor.detail}</p>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* 2. RECOMMENDATIONS SECTION                                            */}
      {/* ===================================================================== */}
      {section === 'recommendations' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-surface border border-edge p-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-ink">Proactive AI Recommendations</h2>
              <p className="text-xs text-ink-muted">
                Review suggestions for categories, overdue items, duplicates, and habits. You stay
                in full control before anything changes.
              </p>
            </div>
            <button
              type="button"
              disabled={recommendationsLoading}
              onClick={() => void onRefreshRecommendations()}
              className="h-9 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 transition-colors cursor-pointer"
            >
              {recommendationsLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{pendingRecs.length > 0 ? 'Refresh Analysis' : 'Analyze Workspace'}</span>
            </button>
          </div>

          {recommendationsError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-500 dark:text-rose-400">
              {recommendationsError}
            </div>
          )}

          {recommendationsLoading && pendingRecs.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-edge p-8 text-center space-y-2.5">
              <Loader2 className="w-5 h-5 animate-spin text-accent-soft mx-auto" />
              <p className="text-sm font-medium text-ink">Scanning your Kova workspace…</p>
              <p className="text-xs text-ink-muted">
                Looking for overlapping categories, duplicates, and focus opportunities.
              </p>
            </div>
          ) : pendingRecs.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-edge p-8 text-center space-y-2">
              <Sparkles className="w-5 h-5 text-accent-soft mx-auto" />
              <p className="text-sm font-medium text-ink">No pending recommendations</p>
              <p className="text-xs text-ink-muted max-w-md mx-auto">
                Your workspace looks clean right now. Click Analyze Workspace anytime to check for
                new improvements.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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

          {historyRecs.length > 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowRecHistory((prev) => !prev)}
                className="text-xs font-medium text-ink-muted hover:text-ink inline-flex items-center gap-1.5 cursor-pointer"
              >
                {showRecHistory ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                <span>Recent history ({historyRecs.length})</span>
              </button>

              {showRecHistory && (
                <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3 opacity-80">
                  {historyRecs.slice(0, 8).map((rec) => (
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
      )}

      {/* ===================================================================== */}
      {/* 3. AI WEEKLY REVIEW SECTION                                           */}
      {/* ===================================================================== */}
      {section === 'review' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-surface border border-edge p-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-ink">AI Weekly Review</h2>
              <p className="text-xs text-ink-muted">
                A concise reflection strictly grounded in your recorded tasks, ideas, categories,
                and habits.
              </p>
            </div>
            <button
              type="button"
              disabled={weeklyReviewLoading}
              onClick={() => void onGenerateWeeklyReview()}
              className="h-9 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 transition-colors cursor-pointer"
            >
              {weeklyReviewLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Calendar className="w-3.5 h-3.5" />
              )}
              <span>{weeklyReview ? 'Refresh Review' : 'Generate Weekly Review'}</span>
            </button>
          </div>

          {weeklyReviewError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-500 dark:text-rose-400">
              {weeklyReviewError}
            </div>
          )}

          {weeklyReviewLoading && !weeklyReview ? (
            <div className="rounded-3xl bg-surface border border-edge p-8 text-center space-y-2.5">
              <Loader2 className="w-5 h-5 animate-spin text-accent-soft mx-auto" />
              <p className="text-sm font-medium text-ink">Preparing your weekly review…</p>
              <p className="text-xs text-ink-muted">
                Summarizing accomplishments, unfinished items, categories, and priorities.
              </p>
            </div>
          ) : !weeklyReview ? (
            <div className="rounded-3xl bg-surface border border-edge p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-[#8215F5]/14 text-accent-soft flex items-center justify-center mx-auto">
                <Calendar className="w-5 h-5" />
              </div>
              <h3 className="font-display text-base font-semibold text-ink">
                Ready for your weekly check-in
              </h3>
              <p className="text-xs sm:text-sm text-ink-muted max-w-md mx-auto leading-relaxed">
                Generate a concise summary of what you completed, what is still open, your most
                active categories, and clear priorities for next week.
              </p>
              <button
                type="button"
                disabled={weeklyReviewLoading}
                onClick={() => void onGenerateWeeklyReview()}
                className="h-10 px-5 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Generate Weekly Review
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Headline card */}
              <section className="rounded-3xl bg-surface border border-edge p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-soft">
                    {weeklyReview.periodLabel}
                  </p>
                  <h3 className="font-display text-lg sm:text-xl font-semibold text-ink">
                    {weeklyReview.headline}
                  </h3>
                  <p className="text-xs text-ink-muted">
                    {weeklyReview.productivityTrend} · {weeklyReview.consistencyNote}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onAskAboutWeeklyReview(weeklyReview)}
                  className="h-9 px-3.5 rounded-xl bg-[#8215F5]/14 hover:bg-[#8215F5]/22 border border-[#8215F5]/35 text-accent-soft text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 transition-colors cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Ask Kova about this review
                </button>
              </section>

              {/* Details Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="rounded-2xl bg-surface border border-edge p-5 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-500 dark:text-emerald-400">
                    Accomplished
                  </h4>
                  {weeklyReview.accomplished.length === 0 ? (
                    <p className="text-xs text-ink-muted">
                      No completed tasks were recorded in this window.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {weeklyReview.accomplished.map((line, idx) => (
                        <li key={idx} className="text-xs sm:text-sm text-ink-soft flex gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="rounded-2xl bg-surface border border-edge p-5 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-500 dark:text-amber-400">
                    Still Unfinished
                  </h4>
                  {weeklyReview.unfinished.length === 0 ? (
                    <p className="text-xs text-ink-muted">
                      No overdue or unfinished items flagged.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {weeklyReview.unfinished.map((line, idx) => (
                        <li key={idx} className="text-xs sm:text-sm text-ink-soft flex gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-2" />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="rounded-2xl bg-surface border border-edge p-5 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Most Active Categories
                  </h4>
                  {weeklyReview.topCategories.length === 0 ? (
                    <p className="text-xs text-ink-muted">No category activity recorded yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {weeklyReview.topCategories.map((cat, idx) => (
                        <div
                          key={`${cat.name}-${idx}`}
                          className="flex items-start justify-between gap-3 text-xs sm:text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-ink">{cat.name}</p>
                            {cat.note && <p className="text-xs text-ink-muted">{cat.note}</p>}
                          </div>
                          <span className="text-xs font-semibold text-accent-soft tabular-nums shrink-0">
                            {cat.count} item{cat.count === 1 ? '' : 's'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="rounded-2xl bg-surface border border-edge p-5 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-accent-soft">
                    Next Week&apos;s Focus
                  </h4>
                  {weeklyReview.nextWeekPriorities.length === 0 ? (
                    <p className="text-xs text-ink-muted">No priorities generated yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {weeklyReview.nextWeekPriorities.map((line, idx) => (
                        <li key={idx} className="text-xs sm:text-sm text-ink-soft flex gap-2">
                          <span className="text-xs font-semibold text-accent-soft tabular-nums">
                            {idx + 1}.
                          </span>
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {weeklyReview.keyIdeas.length > 0 && (
                  <section className="lg:col-span-2 rounded-2xl bg-surface border border-edge p-5 space-y-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-muted inline-flex items-center gap-1.5">
                      <Lightbulb className="w-3.5 h-3.5 text-accent-soft" />
                      Key Ideas Captured
                    </h4>
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {weeklyReview.keyIdeas.map((idea, idx) => (
                        <li
                          key={idx}
                          className="rounded-xl bg-elevated/60 border border-edge px-3 py-2 text-xs sm:text-sm text-ink-soft"
                        >
                          {idea}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* 4. PERSONAL GROWTH & HABITS SECTION                                   */}
      {/* ===================================================================== */}
      {section === 'habits' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-surface border border-edge p-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-ink">Personal Growth &amp; Habits</h2>
              <p className="text-xs text-ink-muted">
                Optional, lightweight daily check-ins. Track streaks and weekly consistency without
                clutter.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddHabit((prev) => !prev)}
              className="h-9 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Habit</span>
            </button>
          </div>

          {/* Add Habit Form */}
          {showAddHabit && (
            <form
              onSubmit={handleCreateHabitSubmit}
              className="rounded-2xl bg-surface border border-edge-strong p-4 space-y-4"
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-ink">New Habit</p>
                <button
                  type="button"
                  onClick={() => setShowAddHabit(false)}
                  aria-label="Close habit form"
                  className="text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <label className="sm:col-span-7 block space-y-1">
                  <span className="text-xs text-ink-muted">Habit name</span>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={newHabitName}
                    onChange={(e) => setNewHabitName(e.target.value)}
                    placeholder="e.g. Morning workout, Read 20 mins, Daily planning"
                    className="w-full h-10 rounded-xl bg-canvas border border-edge-strong px-3 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                  />
                </label>

                <label className="sm:col-span-5 block space-y-1">
                  <span className="text-xs text-ink-muted">Weekly target (days/week)</span>
                  <select
                    value={newHabitTarget}
                    onChange={(e) => setNewHabitTarget(Number(e.target.value))}
                    className="w-full h-10 rounded-xl bg-canvas border border-edge-strong px-3 text-sm text-ink focus:outline-none focus:border-[#8215F5]"
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                      <option key={d} value={d}>
                        {d} {d === 1 ? 'day' : 'days'} / week
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink-muted">Color</span>
                  {HABIT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewHabitColor(c)}
                      aria-label={`Select color ${c}`}
                      className={`w-6 h-6 rounded-full transition-transform cursor-pointer ${
                        newHabitColor === c ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={habitSubmitting || !newHabitName.trim()}
                  className="h-9 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {habitSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  Save Habit
                </button>
              </div>
            </form>
          )}

          {/* Habit list or quick presets */}
          {habits.length === 0 ? (
            <div className="rounded-3xl bg-surface border border-edge p-6 sm:p-8 text-center space-y-4">
              <div className="w-11 h-11 rounded-2xl bg-[#8215F5]/14 text-accent-soft flex items-center justify-center mx-auto">
                <Flame className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-base font-semibold text-ink">
                  No habits tracked yet
                </h3>
                <p className="text-xs sm:text-sm text-ink-muted max-w-md mx-auto">
                  Habits are completely optional. Tap a starter below or create your own to track
                  streaks and weekly consistency.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {HABIT_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    disabled={habitSubmitting}
                    onClick={() => void handleQuickPresetHabit(preset)}
                    className="h-9 px-3.5 rounded-xl bg-elevated hover:bg-tint border border-edge hover:border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-accent-soft" />
                    <span>{preset.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {habits.map((habit) => {
                const stats = computeHabitStats(habit, habitLogs, tz);
                const isEditing = editingHabitId === habit.id;
                const isConfirmDelete = confirmDeleteHabitId === habit.id;

                return (
                  <div
                    key={habit.id}
                    className={`rounded-2xl bg-surface border border-edge p-4 space-y-3 transition-opacity ${
                      habit.active ? '' : 'opacity-65'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <input
                            type="text"
                            value={editHabitName}
                            onChange={(e) => setEditHabitName(e.target.value)}
                            className="sm:col-span-7 h-9 rounded-lg bg-canvas border border-edge-strong px-2.5 text-xs text-ink focus:outline-none focus:border-[#8215F5]"
                          />
                          <select
                            value={editHabitTarget}
                            onChange={(e) => setEditHabitTarget(Number(e.target.value))}
                            className="sm:col-span-5 h-9 rounded-lg bg-canvas border border-edge-strong px-2.5 text-xs text-ink focus:outline-none focus:border-[#8215F5]"
                          >
                            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                              <option key={d} value={d}>
                                {d} days / week
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {HABIT_COLORS.map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => setEditHabitColor(c)}
                                className={`w-5 h-5 rounded-full cursor-pointer ${
                                  editHabitColor === c ? 'ring-2 ring-white' : 'opacity-70'
                                }`}
                                style={{ backgroundColor: c }}
                              />
                            ))}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingHabitId(null)}
                              className="h-8 px-3 rounded-lg bg-elevated text-xs text-ink-soft cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveEditHabit(habit.id)}
                              className="h-8 px-3 rounded-lg bg-[#8215F5] text-white text-xs font-medium cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              type="button"
                              disabled={!habit.active}
                              onClick={() => void onToggleHabitToday(habit.id)}
                              aria-label={
                                stats.completedToday
                                  ? `Uncheck ${habit.name} for today`
                                  : `Check in ${habit.name} for today`
                              }
                              className="w-10 h-10 rounded-xl flex items-center justify-center border transition-all shrink-0 cursor-pointer disabled:cursor-not-allowed"
                              style={
                                stats.completedToday
                                  ? {
                                      backgroundColor: habit.color,
                                      borderColor: habit.color,
                                      color: '#FFFFFF',
                                    }
                                  : {
                                      backgroundColor: `${habit.color}16`,
                                      borderColor: `${habit.color}45`,
                                      color: habit.color,
                                    }
                              }
                            >
                              <Check className="w-4 h-4" strokeWidth={2.6} />
                            </button>

                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-semibold text-ink truncate">
                                  {habit.name}
                                </p>
                                {!habit.active && (
                                  <span className="text-[10px] uppercase tracking-wider text-ink-faint">
                                    Paused
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-[11px] text-ink-muted tabular-nums">
                                <span className="inline-flex items-center gap-1 text-ink-soft">
                                  <Flame className="w-3 h-3 text-amber-500" />
                                  {stats.currentStreak}d streak
                                </span>
                                <span>·</span>
                                <span>
                                  {stats.weeklyCompleted}/{habit.targetDaysPerWeek} this week (
                                  {stats.weeklyPercent}%)
                                </span>
                                <span>·</span>
                                <span>{stats.monthlyPercent}% monthly</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEditHabit(habit)}
                              aria-label={`Edit ${habit.name}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateHabit(habit.id, { active: !habit.active })
                              }
                              aria-label={habit.active ? `Pause ${habit.name}` : `Resume ${habit.name}`}
                              title={habit.active ? 'Pause habit' : 'Resume habit'}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                            >
                              {habit.active ? (
                                <Pause className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteHabitId((prev) =>
                                  prev === habit.id ? null : habit.id,
                                )
                              }
                              aria-label={`Delete ${habit.name}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-rose-500 hover:bg-elevated cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* 14-day compact consistency strip */}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[10px] uppercase tracking-wider text-ink-faint">
                            Last 14 days
                          </span>
                          <div className="flex items-center gap-1">
                            {stats.last14Days.map((d) => (
                              <span
                                key={d.date}
                                title={`${d.date}: ${d.done ? 'Completed' : 'Not logged'}`}
                                className="w-3.5 h-3.5 rounded-[4px] transition-colors"
                                style={{
                                  backgroundColor: d.done ? habit.color : 'var(--color-elevated)',
                                  opacity: d.done ? 0.95 : 0.65,
                                }}
                              />
                            ))}
                          </div>
                        </div>

                        {isConfirmDelete && (
                          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 flex items-center justify-between gap-2">
                            <p className="text-xs text-ink">Delete this habit and its logs?</p>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteHabitId(null)}
                                className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteHabitId(null);
                                  void onDeleteHabit(habit.id);
                                }}
                                className="h-7 px-2.5 rounded-lg bg-rose-500 text-white text-xs font-medium cursor-pointer"
                              >
                                Delete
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
        </div>
      )}

      {/* Subtle optional cloud-sync info banner if new Supabase tables aren't migrated yet */}
      {!cloudTablesReady && (
        <div className="rounded-2xl bg-surface/75 border border-edge px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-ink-muted leading-relaxed">
            Habits and AI recommendations are saved safely on this device. To sync them across all
            devices in Supabase, run the latest table SQL in your Supabase SQL Editor.
          </p>
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="h-8 px-3 rounded-lg bg-elevated hover:bg-tint border border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-accent-soft" />
            Copy SQL
          </button>
        </div>
      )}
    </div>
  );
}
