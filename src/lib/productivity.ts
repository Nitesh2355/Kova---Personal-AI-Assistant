import type {
  DailyActivityPoint,
  Habit,
  HabitLog,
  Item,
  ProductivityFactor,
  ProductivityMetrics,
} from '../shared/types.ts';

function toLocalYmd(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function getWeekdayShort(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
    }).format(date);
  } catch {
    return date.toLocaleDateString('en-US', { weekday: 'short' });
  }
}

export function getTodayYmd(timezone: string): string {
  return toLocalYmd(new Date(), timezone);
}

export function getRecentDateYmds(days: number, timezone: string): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    out.push(toLocalYmd(d, timezone));
  }
  return out;
}

function isActionableItem(item: Item): boolean {
  // Never punish or score capturing ideas or reference notes
  return item.itemType === 'task' || item.itemType === 'reminder';
}

function isOverdueItem(item: Item, now: Date, todayYmd: string, timezone: string): boolean {
  if (!isActionableItem(item) || item.status === 'completed' || !item.dueAt) return false;
  const due = new Date(item.dueAt);
  if (Number.isNaN(due.getTime())) return false;
  if (item.hasExplicitTime) {
    return due.getTime() < now.getTime();
  }
  return toLocalYmd(due, timezone) < todayYmd;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function computeHabitStats(
  habit: Habit,
  logs: HabitLog[],
  timezone: string,
): {
  completedToday: boolean;
  currentStreak: number;
  weeklyCompleted: number;
  weeklyPercent: number;
  monthlyCompleted: number;
  monthlyPercent: number;
  last14Days: Array<{ date: string; done: boolean }>;
} {
  const todayYmd = getTodayYmd(timezone);
  const doneSet = new Set(logs.filter((l) => l.habitId === habit.id).map((l) => l.loggedDate));

  const last7 = getRecentDateYmds(7, timezone);
  const last14 = getRecentDateYmds(14, timezone);
  const last30 = getRecentDateYmds(30, timezone);

  const completedToday = doneSet.has(todayYmd);
  const weeklyCompleted = last7.filter((d) => doneSet.has(d)).length;
  const monthlyCompleted = last30.filter((d) => doneSet.has(d)).length;

  const targetWeek = Math.max(1, Math.min(7, habit.targetDaysPerWeek || 5));
  const weeklyPercent = clampScore((weeklyCompleted / targetWeek) * 100);
  const expectedMonth = Math.max(1, Math.round((targetWeek / 7) * 30));
  const monthlyPercent = clampScore((monthlyCompleted / expectedMonth) * 100);

  // Streak counts consecutive completed days ending today (or yesterday if today not yet checked)
  let currentStreak = 0;
  const now = new Date();
  const startOffset = completedToday ? 0 : 1;
  for (let i = startOffset; i < 365; i++) {
    const ymd = toLocalYmd(new Date(now.getTime() - i * 86_400_000), timezone);
    if (doneSet.has(ymd)) {
      currentStreak++;
    } else {
      break;
    }
  }

  return {
    completedToday,
    currentStreak,
    weeklyCompleted,
    weeklyPercent,
    monthlyCompleted,
    monthlyPercent,
    last14Days: last14.map((date) => ({ date, done: doneSet.has(date) })),
  };
}

/**
 * Deterministic, real-data Productivity Score (0-100).
 * - Based strictly on recorded task/reminder activity and optional habit logs.
 * - Does NOT reward simply adding more tasks.
 * - Does NOT penalize capturing ideas or notes.
 * - Returns hasEnoughData=false ("Not enough data yet") when activity is too sparse.
 */
export function computeProductivityMetrics(
  items: Item[],
  habits: Habit[],
  habitLogs: HabitLog[],
  timezone: string,
): ProductivityMetrics {
  const now = new Date();
  const todayYmd = toLocalYmd(now, timezone);
  const last7Ymds = getRecentDateYmds(7, timezone);
  const prev7Ymds = getRecentDateYmds(14, timezone).slice(0, 7);
  const last30Ymds = getRecentDateYmds(30, timezone);

  const last7Set = new Set(last7Ymds);
  const prev7Set = new Set(prev7Ymds);
  const last30Set = new Set(last30Ymds);

  const actionable = items.filter(isActionableItem);
  const ideasAndNotesCount = items.length - actionable.length;
  const activeHabits = habits.filter((h) => h.active);

  const pendingTasks = actionable.filter((i) => i.status === 'pending').length;
  const overdueTasks = actionable.filter((i) => isOverdueItem(i, now, todayYmd, timezone)).length;
  const completedItems = actionable.filter((i) => i.status === 'completed');

  const completedByDay = new Map<string, number>();
  for (const item of completedItems) {
    const stamp = item.completedAt || item.updatedAt;
    if (!stamp) continue;
    const d = new Date(stamp);
    if (Number.isNaN(d.getTime())) continue;
    const ymd = toLocalYmd(d, timezone);
    completedByDay.set(ymd, (completedByDay.get(ymd) ?? 0) + 1);
  }

  const activeHabitIds = new Set(activeHabits.map((h) => h.id));
  const habitLogsByDay = new Map<string, number>();
  for (const log of habitLogs) {
    if (!activeHabitIds.has(log.habitId)) continue;
    habitLogsByDay.set(log.loggedDate, (habitLogsByDay.get(log.loggedDate) ?? 0) + 1);
  }

  const completedToday = completedByDay.get(todayYmd) ?? 0;
  const completedThisWeek = last7Ymds.reduce((sum, ymd) => sum + (completedByDay.get(ymd) ?? 0), 0);
  const completedPrevWeek = prev7Ymds.reduce((sum, ymd) => sum + (completedByDay.get(ymd) ?? 0), 0);
  const completedThisMonth = last30Ymds.reduce((sum, ymd) => sum + (completedByDay.get(ymd) ?? 0), 0);

  const activeDaysLast7 = last7Ymds.filter(
    (ymd) => (completedByDay.get(ymd) ?? 0) > 0 || (habitLogsByDay.get(ymd) ?? 0) > 0,
  ).length;
  const activeDaysLast30 = last30Ymds.filter(
    (ymd) => (completedByDay.get(ymd) ?? 0) > 0 || (habitLogsByDay.get(ymd) ?? 0) > 0,
  ).length;

  const last7Days: DailyActivityPoint[] = last7Ymds.map((ymd, idx) => {
    const dateObj = new Date(now.getTime() - (6 - idx) * 86_400_000);
    return {
      date: ymd,
      label: getWeekdayShort(dateObj, timezone),
      completed: completedByDay.get(ymd) ?? 0,
      habitsDone: habitLogsByDay.get(ymd) ?? 0,
    };
  });

  // Habit consistency (only when user has at least 1 active habit)
  let habitConsistencyPercent: number | null = null;
  let habitTodayPercent: number | null = null;
  let habitMonthlyPercent: number | null = null;
  if (activeHabits.length > 0) {
    const statsList = activeHabits.map((h) => computeHabitStats(h, habitLogs, timezone));
    habitConsistencyPercent = clampScore(
      statsList.reduce((sum, s) => sum + s.weeklyPercent, 0) / statsList.length,
    );
    habitMonthlyPercent = clampScore(
      statsList.reduce((sum, s) => sum + s.monthlyPercent, 0) / statsList.length,
    );
    const doneTodayCount = statsList.filter((s) => s.completedToday).length;
    habitTodayPercent = clampScore((doneTodayCount / statsList.length) * 100);
  }

  const totalHabitLogsLast30 = last30Ymds.reduce(
    (sum, ymd) => sum + (habitLogsByDay.get(ymd) ?? 0),
    0,
  );

  // Require real recorded activity (at least 2 actionable tasks OR 3 habit logs) before computing a score
  const hasEnoughData =
    actionable.length >= 2 || completedItems.length >= 1 || totalHabitLogsLast30 >= 3;

  if (!hasEnoughData) {
    return {
      hasEnoughData: false,
      overallScore: null,
      todayScore: null,
      weeklyScore: null,
      monthlyScore: null,
      completedTotal: completedItems.length,
      completedToday,
      completedThisWeek,
      completedThisMonth,
      pendingTasks,
      overdueTasks,
      ideasAndNotesCount,
      activeDaysLast7,
      activeDaysLast30,
      habitConsistencyPercent,
      trendDirection: 'insufficient',
      trendLabel: 'Not enough data yet',
      explanation:
        'Complete a few tasks or log habits over the next few days to unlock your real Productivity Score.',
      factors: [],
      last7Days,
    };
  }

  // Factor 1: Task Completion Rate (completed vs planned/active in last 30 days)
  const relevantLast30 = actionable.filter((item) => {
    const createdYmd = toLocalYmd(new Date(item.createdAt), timezone);
    const dueYmd = item.dueAt ? toLocalYmd(new Date(item.dueAt), timezone) : null;
    const doneYmd = item.completedAt ? toLocalYmd(new Date(item.completedAt), timezone) : null;
    return (
      last30Set.has(createdYmd) ||
      (dueYmd !== null && last30Set.has(dueYmd)) ||
      (doneYmd !== null && last30Set.has(doneYmd)) ||
      item.status === 'pending'
    );
  });
  const completionRate =
    relevantLast30.length > 0
      ? clampScore(
          (relevantLast30.filter((i) => i.status === 'completed').length / relevantLast30.length) *
            100,
        )
      : completedThisMonth > 0
        ? 100
        : 0;

  // Factor 2: Planned vs Completed (items with a due date in last 7 days or overdue)
  const plannedWindow = actionable.filter((item) => {
    if (!item.dueAt) return false;
    const dueYmd = toLocalYmd(new Date(item.dueAt), timezone);
    return last7Set.has(dueYmd) || isOverdueItem(item, now, todayYmd, timezone);
  });
  const plannedScore =
    plannedWindow.length > 0
      ? clampScore(
          (plannedWindow.filter((i) => i.status === 'completed').length / plannedWindow.length) *
            100,
        )
      : completionRate;

  // Factor 3: On-Time / Overdue Control (penalizes overdue proportion fairly)
  const scheduledPendingCount = actionable.filter((i) => i.status === 'pending' && i.dueAt).length;
  const overdueDenominator = Math.max(scheduledPendingCount + completedThisWeek, overdueTasks, 1);
  const onTimeScore =
    overdueTasks === 0
      ? 100
      : clampScore(100 - (overdueTasks / overdueDenominator) * 85);

  // Factor 4: Consistency across the last 7 days (active days / 5-day healthy weekly target)
  const consistencyScore = clampScore((activeDaysLast7 / 5) * 100);

  // Combine weighted factors cleanly (include habits when enabled)
  const factors: ProductivityFactor[] = [];
  let weeklyScore: number;

  if (habitConsistencyPercent !== null) {
    factors.push(
      {
        label: 'Task completion',
        valueLabel: `${completionRate}%`,
        score: completionRate,
        weight: 30,
        detail: `${completedItems.length} completed of ${actionable.length} tasks & reminders`,
      },
      {
        label: 'Planned vs completed',
        valueLabel: `${plannedScore}%`,
        score: plannedScore,
        weight: 20,
        detail:
          plannedWindow.length > 0
            ? `${plannedWindow.filter((i) => i.status === 'completed').length} of ${plannedWindow.length} scheduled items done`
            : 'No due dates in the last 7 days',
      },
      {
        label: 'Overdue control',
        valueLabel: overdueTasks === 0 ? 'Clear' : `${overdueTasks} overdue`,
        score: onTimeScore,
        weight: 15,
        detail:
          overdueTasks === 0
            ? 'No overdue tasks right now'
            : `${overdueTasks} overdue item${overdueTasks === 1 ? '' : 's'} needing attention`,
      },
      {
        label: 'Weekly consistency',
        valueLabel: `${activeDaysLast7}/7 days`,
        score: consistencyScore,
        weight: 20,
        detail: `Active on ${activeDaysLast7} of the last 7 days`,
      },
      {
        label: 'Habit consistency',
        valueLabel: `${habitConsistencyPercent}%`,
        score: habitConsistencyPercent,
        weight: 15,
        detail: `${activeHabits.length} active habit${activeHabits.length === 1 ? '' : 's'} tracked`,
      },
    );
    weeklyScore = clampScore(
      completionRate * 0.3 +
        plannedScore * 0.2 +
        onTimeScore * 0.15 +
        consistencyScore * 0.2 +
        habitConsistencyPercent * 0.15,
    );
  } else {
    factors.push(
      {
        label: 'Task completion',
        valueLabel: `${completionRate}%`,
        score: completionRate,
        weight: 35,
        detail: `${completedItems.length} completed of ${actionable.length} tasks & reminders`,
      },
      {
        label: 'Planned vs completed',
        valueLabel: `${plannedScore}%`,
        score: plannedScore,
        weight: 25,
        detail:
          plannedWindow.length > 0
            ? `${plannedWindow.filter((i) => i.status === 'completed').length} of ${plannedWindow.length} scheduled items done`
            : 'Based on recent task completions',
      },
      {
        label: 'Overdue control',
        valueLabel: overdueTasks === 0 ? 'Clear' : `${overdueTasks} overdue`,
        score: onTimeScore,
        weight: 20,
        detail:
          overdueTasks === 0
            ? 'No overdue tasks right now'
            : `${overdueTasks} overdue item${overdueTasks === 1 ? '' : 's'} needing attention`,
      },
      {
        label: 'Weekly consistency',
        valueLabel: `${activeDaysLast7}/7 days`,
        score: consistencyScore,
        weight: 20,
        detail: `Active on ${activeDaysLast7} of the last 7 days`,
      },
    );
    weeklyScore = clampScore(
      completionRate * 0.35 +
        plannedScore * 0.25 +
        onTimeScore * 0.2 +
        consistencyScore * 0.2,
    );
  }

  // Today's score (based strictly on items due today, items completed today, and today's habits)
  const dueTodayItems = actionable.filter(
    (i) => i.dueAt && toLocalYmd(new Date(i.dueAt), timezone) === todayYmd,
  );
  let todayScore: number | null = null;
  if (dueTodayItems.length > 0 || completedToday > 0 || (habitLogsByDay.get(todayYmd) ?? 0) > 0) {
    const doneTodayPlanned = dueTodayItems.filter((i) => i.status === 'completed').length;
    const taskPart =
      dueTodayItems.length > 0
        ? clampScore(((doneTodayPlanned + Math.min(completedToday, 2) * 0.25) / dueTodayItems.length) * 100)
        : completedToday > 0
          ? clampScore(Math.min(100, 65 + completedToday * 15))
          : 40;
    const overdueAdj = overdueTasks > 0 ? Math.max(0, 100 - overdueTasks * 12) : 100;
    todayScore =
      habitTodayPercent !== null
        ? clampScore(taskPart * 0.6 + overdueAdj * 0.15 + habitTodayPercent * 0.25)
        : clampScore(taskPart * 0.78 + overdueAdj * 0.22);
  }

  // Monthly score (30-day completion + 30-day consistency + monthly habit consistency)
  const monthlyConsistency = clampScore((activeDaysLast30 / 20) * 100);
  const monthlyScore =
    habitMonthlyPercent !== null
      ? clampScore(
          completionRate * 0.4 +
            onTimeScore * 0.2 +
            monthlyConsistency * 0.2 +
            habitMonthlyPercent * 0.2,
        )
      : clampScore(completionRate * 0.45 + onTimeScore * 0.25 + monthlyConsistency * 0.3);

  // Trend compared to prior 7 days
  let trendDirection: ProductivityMetrics['trendDirection'] = 'steady';
  let trendLabel = 'Steady pace this week';
  if (completedPrevWeek === 0 && completedThisWeek > 0) {
    trendDirection = 'up';
    trendLabel = `${completedThisWeek} task${completedThisWeek === 1 ? '' : 's'} finished this week`;
  } else if (completedPrevWeek > 0) {
    const delta = completedThisWeek - completedPrevWeek;
    if (delta >= 2) {
      trendDirection = 'up';
      trendLabel = `+${delta} more completions vs last week`;
    } else if (delta <= -2) {
      trendDirection = 'down';
      trendLabel = `${Math.abs(delta)} fewer completions vs last week`;
    } else {
      trendDirection = 'steady';
      trendLabel = 'Consistent with last week';
    }
  } else {
    trendDirection = 'insufficient';
    trendLabel = 'Building weekly baseline';
  }

  const explanation =
    habitConsistencyPercent !== null
      ? 'Weighted from task completion, scheduled follow-through, overdue control, active days, and habit consistency. Ideas and notes are never penalized.'
      : 'Weighted from task completion, scheduled follow-through, overdue control, and weekly consistency. Ideas and notes are never penalized.';

  return {
    hasEnoughData: true,
    overallScore: weeklyScore,
    todayScore,
    weeklyScore,
    monthlyScore,
    completedTotal: completedItems.length,
    completedToday,
    completedThisWeek,
    completedThisMonth,
    pendingTasks,
    overdueTasks,
    ideasAndNotesCount,
    activeDaysLast7,
    activeDaysLast30,
    habitConsistencyPercent,
    trendDirection,
    trendLabel,
    explanation,
    factors,
    last7Days,
  };
}
