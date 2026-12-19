import { ArrowRight, Lightbulb, Loader2, Mic, Plus, Sparkles } from 'lucide-react';
import { memo, useMemo, useState, type FormEvent } from 'react';
import {
  formatCurrentDate,
  getGreeting,
  isDateToday,
  isItemOverdue,
  isItemUpcoming,
  suggestCategoryId,
} from '../lib/helpers.ts';
import type {
  AiRecommendation,
  Category,
  Item,
  ItemType,
  ProductivityMetrics,
  Profile,
} from '../shared/types.ts';
import { CategoryIcon } from './CategoryIcon.tsx';
import { ItemRow } from './ItemRow.tsx';

interface HomeDashboardProps {
  profile: Profile;
  categories: Category[];
  items: Item[];
  productivity: ProductivityMetrics;
  topRecommendation: AiRecommendation | null;
  pendingRecommendationsCount: number;
  onQuickTextCapture: (text: string, useAi: boolean) => Promise<void>;
  onOpenVoice: () => void;
  onOpenQuickAdd: (opts?: { itemType?: ItemType; categoryId?: string }) => void;
  onOpenCategory: (categoryId: string) => void;
  onToggleComplete: (item: Item) => void;
  onToggleFavourite: (item: Item) => void;
  onEditItem: (item: Item) => void;
  onDeleteItem: (item: Item) => void;
  onSnooze: (reminderId: string, option: '15m' | '1h' | 'tomorrow') => void;
  onOpenLibrary: () => void;
  onOpenInsights: () => void;
  onOpenAiRecommendations: () => void;
}

export const HomeDashboard = memo(function HomeDashboard({
  profile,
  categories,
  items,
  productivity,
  topRecommendation,
  pendingRecommendationsCount,
  onQuickTextCapture,
  onOpenVoice,
  onOpenQuickAdd,
  onOpenCategory,
  onToggleComplete,
  onToggleFavourite,
  onEditItem,
  onDeleteItem,
  onSnooze,
  onOpenLibrary,
  onOpenInsights,
  onOpenAiRecommendations,
}: HomeDashboardProps) {
  const [quickText, setQuickText] = useState('');
  const [capturing, setCapturing] = useState(false);

  const tz = profile.timezone || 'Asia/Kolkata';
  const greeting = getGreeting(tz);
  const currentDate = formatCurrentDate(tz);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const {
    pendingActionCount,
    overdueItems,
    todayItems,
    upcomingItems,
    undatedPending,
    recentIdeas,
    categoryPendingCounts,
  } = useMemo(() => {
    const counts = new Map<string, number>();
    const overdue: Item[] = [];
    const today: Item[] = [];
    const upcoming: Item[] = [];
    const undated: Item[] = [];
    const ideas: Item[] = [];
    let pendingActions = 0;

    for (const item of items) {
      if (item.status === 'pending') {
        counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
        if (item.itemType === 'task' || item.itemType === 'reminder') {
          pendingActions++;
          const taskDeadline = item.itemType === 'task' ? item.dueByAt : null;
          const effectiveDate = taskDeadline || item.dueAt;
          if (isItemOverdue(item, tz)) {
            overdue.push(item);
          } else if (taskDeadline) {
            // A task with a future deadline stays in Today's Tasks until it expires.
            today.push(item);
          } else if (!effectiveDate) {
            undated.push(item);
          } else if (isDateToday(effectiveDate, tz)) {
            today.push(item);
          } else if (isItemUpcoming({ ...item, dueAt: effectiveDate }, tz)) {
            upcoming.push(item);
          }
        }
      }
      if (item.itemType === 'idea') {
        ideas.push(item);
      }
    }

    const byDueAsc = (a: Item, b: Item) =>
      new Date((a.itemType === 'task' ? a.dueByAt : null) || a.dueAt || a.createdAt).getTime() -
      new Date((b.itemType === 'task' ? b.dueByAt : null) || b.dueAt || b.createdAt).getTime();
    const byCreatedDesc = (a: Item, b: Item) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();

    overdue.sort(byDueAsc);
    today.sort(byDueAsc);
    upcoming.sort(byDueAsc);
    undated.sort(byCreatedDesc);
    ideas.sort(byCreatedDesc);

    return {
      pendingActionCount: pendingActions,
      overdueItems: overdue,
      todayItems: today,
      upcomingItems: upcoming.slice(0, 8),
      undatedPending: undated.slice(0, 5),
      recentIdeas: ideas.slice(0, 4),
      categoryPendingCounts: counts,
    };
  }, [items, tz]);

  const suggestedCat = useMemo(() => {
    const id = suggestCategoryId(quickText, categories);
    return id ? categoryMap.get(id) ?? null : null;
  }, [quickText, categories, categoryMap]);

  const submitQuickCapture = async (useAi: boolean) => {
    const cleaned = quickText.trim();
    if (!cleaned || capturing) return;
    setCapturing(true);
    try {
      await onQuickTextCapture(cleaned, useAi);
      setQuickText('');
    } finally {
      setCapturing(false);
    }
  };

  const handleQuickSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuickCapture(false);
  };

  const firstName =
    profile.displayName && profile.displayName !== 'Personal'
      ? profile.displayName.split(' ')[0]
      : '';

  return (
    <div className="space-y-8">
      {/* Greeting & Compact Overview */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="text-sm text-ink-muted">{currentDate}</p>
            <h1 className="mt-1 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
              {greeting}
              {firstName ? `, ${firstName}` : ''}
            </h1>
          </div>

          {/* Clean unboxed overview counters (tabular numerals, zero pill clutter) */}
          <div className="flex items-center gap-4 text-xs sm:text-sm text-ink-muted tabular-nums">
            <span>
              <strong className="text-ink font-semibold">{pendingActionCount}</strong>{' '}
              pending
            </span>
            <span aria-hidden="true" className="text-edge-strong">
              ·
            </span>
            <span>
              <strong className="text-accent-soft font-semibold">{todayItems.length}</strong> today
            </span>
            {overdueItems.length > 0 && (
              <>
                <span aria-hidden="true" className="text-edge-strong">
                  ·
                </span>
                <span>
                  <strong className="text-rose-500 dark:text-rose-400 font-semibold">
                    {overdueItems.length}
                  </strong>{' '}
                  overdue
                </span>
              </>
            )}
          </div>
        </div>

        {/* QUICK CAPTURE Bar */}
        <form onSubmit={handleQuickSubmit} className="relative">
          <div className="flex items-center gap-2 rounded-2xl bg-surface border border-edge-strong focus-within:border-[#8215F5]/70 px-3 py-2 transition-colors">
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder="Capture a task, idea, or say “Kal subah 10 baje iQOO follow-up”…"
              className="flex-1 min-w-0 bg-transparent text-[15px] text-ink placeholder:text-ink-faint focus:outline-none pl-2 pr-1.5"
            />

            {quickText.trim().length > 0 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={capturing}
                  onClick={() => void submitQuickCapture(true)}
                  title="Interpret natural language with AI"
                  className="h-9 px-3 rounded-xl bg-[#8215F5]/15 hover:bg-[#8215F5]/25 text-accent-soft text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {capturing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">AI Parse</span>
                </button>
                <button
                  type="submit"
                  disabled={capturing}
                  className="h-9 px-3.5 rounded-xl bg-ink text-canvas hover:opacity-90 text-xs font-semibold transition-opacity whitespace-nowrap cursor-pointer"
                >
                  Save
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onOpenVoice}
              aria-label="Speak command with voice assistant"
              title="Speak in English, Hindi, or Hinglish"
              className="w-10 h-10 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <Mic className="w-4 h-4" />
            </button>
          </div>

          {suggestedCat && quickText.trim().length > 2 && (
            <p className="mt-1.5 pl-3 text-[11px] text-ink-muted">
              Will save to{' '}
              <span className="text-accent-soft font-medium">{suggestedCat.name}</span> · Press
              Enter to quick-save or tap AI Parse for date &amp; time extraction
            </p>
          )}
        </form>

        {/* Subtle Productivity Summary & AI Recommendation Preview */}
        <div
          className={`grid grid-cols-1 gap-2.5 ${
            topRecommendation ? 'sm:grid-cols-2' : ''
          }`}
        >
          <button
            type="button"
            onClick={onOpenInsights}
            className="flex items-center justify-between gap-3 rounded-2xl bg-surface/80 hover:bg-surface border border-edge hover:border-edge-strong px-4 py-3 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Productivity
              </p>
              {productivity.hasEnoughData && productivity.overallScore !== null ? (
                <p className="mt-0.5 text-sm text-ink truncate tabular-nums">
                  <strong className="font-semibold text-accent-soft">
                    {productivity.overallScore}/100
                  </strong>{' '}
                  <span className="text-ink-muted text-xs">
                    · {productivity.completedThisWeek} done this week · {productivity.activeDaysLast7}/7 active days
                  </span>
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-ink-muted truncate">
                  Not enough data yet · View Insights, Weekly Review &amp; Habits
                </p>
              )}
            </div>
            <span className="text-xs font-medium text-accent-soft inline-flex items-center gap-1 shrink-0">
              Insights
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          {topRecommendation && (
            <button
              type="button"
              onClick={onOpenAiRecommendations}
              className="flex items-center justify-between gap-3 rounded-2xl bg-[#8215F5]/8 hover:bg-[#8215F5]/14 border border-[#8215F5]/25 hover:border-[#8215F5]/45 px-4 py-3 text-left transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-soft inline-flex items-center gap-1.5">
                  <Sparkles className="w-3 h-3" />
                  Kova AI Suggestion
                  {pendingRecommendationsCount > 1 ? ` (${pendingRecommendationsCount})` : ''}
                </p>
                <p className="mt-0.5 text-sm font-medium text-ink truncate">
                  {topRecommendation.title}
                </p>
              </div>
              <span className="text-xs font-medium text-accent-soft inline-flex items-center gap-1 shrink-0">
                Review
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Main Responsive 2-Column Command Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Primary Column: Overdue, Today, Upcoming */}
        <div className="lg:col-span-7 space-y-7">
          {/* OVERDUE */}
          {overdueItems.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold tracking-wider text-rose-500 dark:text-rose-400 uppercase">
                  Overdue ({overdueItems.length})
                </h2>
              </div>
              <div className="space-y-2">
                {overdueItems.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    category={categoryMap.get(item.categoryId)}
                    timezone={tz}
                    onToggleComplete={onToggleComplete}
                    onToggleFavourite={onToggleFavourite}
                    onEdit={onEditItem}
                    onDelete={onDeleteItem}
                    onSnooze={onSnooze}
                  />
                ))}
              </div>
            </section>
          )}

          {/* TODAY */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Today
              </h2>
              <button
                type="button"
                onClick={() => onOpenQuickAdd({ itemType: 'reminder' })}
                className="text-xs font-medium text-accent-soft hover:text-ink inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add reminder
              </button>
            </div>

            {todayItems.length === 0 ? (
              <div className="rounded-2xl bg-surface border border-edge px-5 py-6 text-center">
                <p className="text-sm font-medium text-ink-soft">Nothing scheduled for today</p>
                <p className="mt-1 text-xs text-ink-muted">
                  Tap the purple + button or speak to add a task or reminder.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {todayItems.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    category={categoryMap.get(item.categoryId)}
                    timezone={tz}
                    onToggleComplete={onToggleComplete}
                    onToggleFavourite={onToggleFavourite}
                    onEdit={onEditItem}
                    onDelete={onDeleteItem}
                    onSnooze={onSnooze}
                  />
                ))}
              </div>
            )}
          </section>

          {/* UPCOMING */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Upcoming
              </h2>
              {upcomingItems.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  View all
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {upcomingItems.length === 0 ? (
              <div className="rounded-2xl bg-surface/75 border border-edge px-5 py-5 text-sm text-ink-muted">
                No upcoming reminders yet.
              </div>
            ) : (
              <div className="space-y-2">
                {upcomingItems.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    category={categoryMap.get(item.categoryId)}
                    timezone={tz}
                    onToggleComplete={onToggleComplete}
                    onToggleFavourite={onToggleFavourite}
                    onEdit={onEditItem}
                    onDelete={onDeleteItem}
                    onSnooze={onSnooze}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Undated Pending Tasks */}
          {undatedPending.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                  Open Tasks
                </h2>
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  All tasks
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              <div className="space-y-2">
                {undatedPending.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    category={categoryMap.get(item.categoryId)}
                    timezone={tz}
                    onToggleComplete={onToggleComplete}
                    onToggleFavourite={onToggleFavourite}
                    onEdit={onEditItem}
                    onDelete={onDeleteItem}
                    onSnooze={onSnooze}
                    compact
                  />
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right Secondary Column: Recently Added Ideas & Quick Categories */}
        <div className="lg:col-span-5 space-y-7">
          {/* RECENTLY ADDED IDEAS */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Recent Ideas
              </h2>
              <button
                type="button"
                onClick={() => onOpenQuickAdd({ itemType: 'idea' })}
                className="text-xs font-medium text-accent-soft hover:text-ink inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New idea
              </button>
            </div>

            {recentIdeas.length === 0 ? (
              <div className="rounded-2xl bg-surface border border-edge px-4 py-5 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-tint text-accent-soft flex items-center justify-center shrink-0">
                  <Lightbulb className="w-4 h-4" />
                </div>
                <p className="text-xs text-ink-muted leading-relaxed">
                  Capture video topics, campaign thoughts, or sudden sparks - ideas stay saved until
                  you delete them.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {recentIdeas.map((idea) => (
                  <ItemRow
                    key={idea.id}
                    item={idea}
                    category={categoryMap.get(idea.categoryId)}
                    timezone={tz}
                    onToggleComplete={onToggleComplete}
                    onToggleFavourite={onToggleFavourite}
                    onEdit={onEditItem}
                    onDelete={onDeleteItem}
                    compact
                  />
                ))}
              </div>
            )}
          </section>

          {/* QUICK ACCESS CATEGORIES */}
          <section className="space-y-3">
            <h2 className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
              Areas
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              {categories.map((cat) => {
                const count = categoryPendingCounts.get(cat.id) ?? 0;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onOpenCategory(cat.id)}
                    className="flex items-center gap-3 rounded-2xl bg-surface hover:bg-elevated border border-edge hover:border-edge-strong px-3.5 py-3 text-left transition-colors cursor-pointer"
                  >
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${cat.color}1C` }}
                    >
                      <CategoryIcon
                        name={cat.icon}
                        className="w-4 h-4"
                        style={{ color: cat.color }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-ink truncate">{cat.name}</p>
                      <p className="text-[11px] text-ink-muted tabular-nums">
                        {count} {count === 1 ? 'item' : 'items'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
});
