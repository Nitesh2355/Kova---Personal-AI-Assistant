import type {
  AiRecommendation,
  Category,
  CategoryIconName,
  Habit,
  HabitLog,
  Item,
  RecommendationAction,
  RecommendationStatus,
} from '../shared/types.ts';
import { supabase } from './supabase.ts';
import { supabaseRepo } from './supabaseRepository.ts';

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

// Per-user localStorage fallback when optional Supabase tables haven't been migrated yet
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

interface HabitRow {
  id: string;
  user_id: string;
  name: string;
  target_days_per_week: number;
  color: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

interface HabitLogRow {
  id: string;
  user_id: string;
  habit_id: string;
  logged_date: string;
  created_at: string;
}

interface RecommendationRow {
  id: string;
  user_id: string;
  category: AiRecommendation['category'];
  title: string;
  summary: string;
  reason: string;
  expected_benefit: string;
  proposed_changes: RecommendationAction[];
  is_destructive: boolean;
  status: RecommendationStatus;
  applied_at: string | null;
  created_at: string;
}

function mapHabit(row: HabitRow): Habit {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    targetDaysPerWeek: row.target_days_per_week ?? 5,
    color: row.color || '#8215F5',
    active: row.active ?? true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHabitLog(row: HabitLogRow): HabitLog {
  return {
    id: row.id,
    userId: row.user_id,
    habitId: row.habit_id,
    loggedDate: String(row.logged_date).slice(0, 10),
    createdAt: row.created_at,
  };
}

function mapRecommendation(row: RecommendationRow): AiRecommendation {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    summary: row.summary || '',
    reason: row.reason || '',
    expectedBenefit: row.expected_benefit || '',
    proposedChanges: Array.isArray(row.proposed_changes) ? row.proposed_changes : [],
    isDestructive: Boolean(row.is_destructive),
    status: row.status || 'pending',
    appliedAt: row.applied_at,
    createdAt: row.created_at,
  };
}

const habitsKey = (userId: string) => `kova.habits.v1.${userId}`;
const habitLogsKey = (userId: string) => `kova.habitLogs.v1.${userId}`;
const recsKey = (userId: string) => `kova.aiRecs.v1.${userId}`;

export const assistantRepo = {
  // =========================================================================
  // HABITS & HABIT LOGS
  // =========================================================================

  async loadAssistantData(userId: string): Promise<{
    habits: Habit[];
    habitLogs: HabitLog[];
    recommendations: AiRecommendation[];
    cloudTablesReady: boolean;
  }> {
    const [habitsRes, logsRes, recsRes] = await Promise.all([
      supabase
        .from('habits')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: true }),
      supabase
        .from('habit_logs')
        .select('*')
        .eq('user_id', userId)
        .order('logged_date', { ascending: false })
        .limit(400),
      supabase
        .from('ai_recommendations')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(30),
    ]);

    const missingHabits = isMissingTable(habitsRes.error) || isMissingTable(logsRes.error);
    const missingRecs = isMissingTable(recsRes.error);

    const habits = missingHabits
      ? readLocal<Habit[]>(habitsKey(userId), [])
      : ((habitsRes.data as HabitRow[]) || []).map(mapHabit);

    const habitLogs = missingHabits
      ? readLocal<HabitLog[]>(habitLogsKey(userId), [])
      : ((logsRes.data as HabitLogRow[]) || []).map(mapHabitLog);

    const recommendations = missingRecs
      ? readLocal<AiRecommendation[]>(recsKey(userId), [])
      : ((recsRes.data as RecommendationRow[]) || []).map(mapRecommendation);

    return {
      habits,
      habitLogs,
      recommendations,
      cloudTablesReady: !missingHabits && !missingRecs,
    };
  },

  async createHabit(
    userId: string,
    payload: { name: string; targetDaysPerWeek: number; color: string },
  ): Promise<Habit> {
    const cleanName = payload.name.trim().slice(0, 80);
    const target = Math.max(1, Math.min(7, Math.round(payload.targetDaysPerWeek || 5)));
    const { data, error } = await supabase
      .from('habits')
      .insert({
        user_id: userId,
        name: cleanName,
        target_days_per_week: target,
        color: payload.color || '#8215F5',
        active: true,
      })
      .select('*')
      .single();

    if (error) {
      if (isMissingTable(error)) {
        const now = new Date().toISOString();
        const localHabit: Habit = {
          id: makeUuid(),
          userId,
          name: cleanName,
          targetDaysPerWeek: target,
          color: payload.color || '#8215F5',
          active: true,
          createdAt: now,
          updatedAt: now,
        };
        const existing = readLocal<Habit[]>(habitsKey(userId), []);
        writeLocal(habitsKey(userId), [...existing, localHabit]);
        return localHabit;
      }
      throw new Error(error.message || 'Could not create habit.');
    }

    return mapHabit(data as HabitRow);
  },

  async updateHabit(
    userId: string,
    habitId: string,
    patch: { name?: string; targetDaysPerWeek?: number; color?: string; active?: boolean },
  ): Promise<Habit> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) dbPatch.name = patch.name.trim().slice(0, 80);
    if (patch.targetDaysPerWeek !== undefined) {
      dbPatch.target_days_per_week = Math.max(1, Math.min(7, Math.round(patch.targetDaysPerWeek)));
    }
    if (patch.color !== undefined) dbPatch.color = patch.color;
    if (patch.active !== undefined) dbPatch.active = patch.active;

    const { data, error } = await supabase
      .from('habits')
      .update(dbPatch)
      .eq('id', habitId)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error) {
      if (isMissingTable(error)) {
        const existing = readLocal<Habit[]>(habitsKey(userId), []);
        let updatedHabit: Habit | null = null;
        const next = existing.map((h) => {
          if (h.id !== habitId) return h;
          updatedHabit = {
            ...h,
            name: patch.name !== undefined ? patch.name.trim().slice(0, 80) : h.name,
            targetDaysPerWeek:
              patch.targetDaysPerWeek !== undefined
                ? Math.max(1, Math.min(7, Math.round(patch.targetDaysPerWeek)))
                : h.targetDaysPerWeek,
            color: patch.color ?? h.color,
            active: patch.active ?? h.active,
            updatedAt: new Date().toISOString(),
          };
          return updatedHabit;
        });
        writeLocal(habitsKey(userId), next);
        if (!updatedHabit) throw new Error('Habit not found.');
        return updatedHabit;
      }
      throw new Error(error.message || 'Could not update habit.');
    }

    return mapHabit(data as HabitRow);
  },

  async deleteHabit(userId: string, habitId: string): Promise<void> {
    const { error } = await supabase
      .from('habits')
      .delete()
      .eq('id', habitId)
      .eq('user_id', userId);

    if (error) {
      if (isMissingTable(error)) {
        const nextHabits = readLocal<Habit[]>(habitsKey(userId), []).filter(
          (h) => h.id !== habitId,
        );
        const nextLogs = readLocal<HabitLog[]>(habitLogsKey(userId), []).filter(
          (l) => l.habitId !== habitId,
        );
        writeLocal(habitsKey(userId), nextHabits);
        writeLocal(habitLogsKey(userId), nextLogs);
        return;
      }
      throw new Error(error.message || 'Could not delete habit.');
    }
  },

  async toggleHabitLog(
    userId: string,
    habitId: string,
    loggedDate: string,
    existingLog: HabitLog | undefined,
  ): Promise<{ added?: HabitLog; removedLogId?: string }> {
    if (existingLog) {
      const { error } = await supabase
        .from('habit_logs')
        .delete()
        .eq('id', existingLog.id)
        .eq('user_id', userId);

      if (error) {
        if (isMissingTable(error)) {
          const nextLogs = readLocal<HabitLog[]>(habitLogsKey(userId), []).filter(
            (l) => l.id !== existingLog.id,
          );
          writeLocal(habitLogsKey(userId), nextLogs);
          return { removedLogId: existingLog.id };
        }
        throw new Error(error.message || 'Could not update habit log.');
      }
      return { removedLogId: existingLog.id };
    }

    const { data, error } = await supabase
      .from('habit_logs')
      .insert({
        user_id: userId,
        habit_id: habitId,
        logged_date: loggedDate,
      })
      .select('*')
      .single();

    if (error) {
      if (isMissingTable(error)) {
        const localLog: HabitLog = {
          id: makeUuid(),
          userId,
          habitId,
          loggedDate,
          createdAt: new Date().toISOString(),
        };
        const existing = readLocal<HabitLog[]>(habitLogsKey(userId), []);
        writeLocal(habitLogsKey(userId), [localLog, ...existing]);
        return { added: localLog };
      }
      throw new Error(error.message || 'Could not log habit.');
    }

    return { added: mapHabitLog(data as HabitLogRow) };
  },

  // =========================================================================
  // AI RECOMMENDATIONS PERSISTENCE
  // =========================================================================

  async persistGeneratedRecommendations(
    userId: string,
    generated: AiRecommendation[],
    previous: AiRecommendation[],
  ): Promise<AiRecommendation[]> {
    // Keep applied & dismissed history; replace stale pending recommendations with fresh analysis
    const history = previous.filter((r) => r.status !== 'pending').slice(0, 20);
    const dismissedTitles = new Set(
      history.filter((r) => r.status === 'dismissed').map((r) => r.title.toLowerCase()),
    );
    const freshPending = generated
      .filter((r) => !dismissedTitles.has(r.title.toLowerCase()))
      .map((r) => ({
        ...r,
        id: r.id || makeUuid(),
        status: 'pending' as const,
        createdAt: r.createdAt || new Date().toISOString(),
      }));

    // Attempt Supabase sync; fall back gracefully to localStorage if table not migrated yet
    const { error: delErr } = await supabase
      .from('ai_recommendations')
      .delete()
      .eq('user_id', userId)
      .eq('status', 'pending');

    if (delErr) {
      if (isMissingTable(delErr)) {
        const merged = [...freshPending, ...history];
        writeLocal(recsKey(userId), merged);
        return merged;
      }
      // Non-fatal fallback
      const merged = [...freshPending, ...history];
      writeLocal(recsKey(userId), merged);
      return merged;
    }

    if (freshPending.length > 0) {
      const { data, error: insErr } = await supabase
        .from('ai_recommendations')
        .insert(
          freshPending.map((rec) => ({
            user_id: userId,
            category: rec.category,
            title: rec.title,
            summary: rec.summary,
            reason: rec.reason,
            expected_benefit: rec.expectedBenefit,
            proposed_changes: rec.proposedChanges,
            is_destructive: rec.isDestructive,
            status: 'pending',
          })),
        )
        .select('*');

      if (!insErr && data) {
        return [...(data as RecommendationRow[]).map(mapRecommendation), ...history];
      }
    }

    return [...freshPending, ...history];
  },

  async updateRecommendationRecord(
    userId: string,
    rec: AiRecommendation,
    allCurrent: AiRecommendation[],
  ): Promise<AiRecommendation[]> {
    const nextList = allCurrent.map((r) => (r.id === rec.id ? rec : r));

    const { error } = await supabase
      .from('ai_recommendations')
      .update({
        title: rec.title,
        summary: rec.summary,
        reason: rec.reason,
        expected_benefit: rec.expectedBenefit,
        proposed_changes: rec.proposedChanges,
        is_destructive: rec.isDestructive,
        status: rec.status,
        applied_at: rec.appliedAt ?? null,
      })
      .eq('id', rec.id)
      .eq('user_id', userId);

    if (error) {
      writeLocal(recsKey(userId), nextList);
    }

    return nextList;
  },

  // =========================================================================
  // SAFE RECOMMENDATION EXECUTOR (Explicit user approval only)
  // =========================================================================

  async applyRecommendationChanges(params: {
    userId: string;
    recommendation: AiRecommendation;
    categories: Category[];
    items: Item[];
    habits: Habit[];
  }): Promise<{
    categories: Category[];
    items: Item[];
    habits: Habit[];
    appliedCount: number;
    failures: string[];
  }> {
    let nextCategories = [...params.categories];
    let nextItems = [...params.items];
    let nextHabits = [...params.habits];
    let appliedCount = 0;
    const failures: string[] = [];

    const findCategoryByName = (name?: string): Category | undefined => {
      if (!name?.trim()) return undefined;
      const needle = name.trim().toLowerCase();
      return nextCategories.find((c) => c.name.trim().toLowerCase() === needle);
    };

    const ensureCategory = async (
      name: string,
      icon?: CategoryIconName,
      color?: string,
    ): Promise<Category> => {
      const existing = findCategoryByName(name);
      if (existing) return existing;
      const created = await supabaseRepo.createCategory(params.userId, {
        name: name.trim(),
        icon: icon || 'folder',
        color: color || '#8215F5',
        sortOrder: nextCategories.length,
      });
      nextCategories = [...nextCategories, created];
      return created;
    };

    for (const action of params.recommendation.proposedChanges) {
      try {
        switch (action.type) {
          case 'create_category': {
            const targetName = action.targetCategoryName?.trim();
            if (!targetName) {
              failures.push('Skipped creating a category with an empty name.');
              break;
            }
            const targetCat = await ensureCategory(
              targetName,
              action.newCategoryIcon,
              action.newCategoryColor,
            );
            // Optionally move matching items into the new category
            if (action.itemIds?.length) {
              for (const itemId of action.itemIds) {
                const targetItem = nextItems.find((i) => i.id === itemId);
                if (!targetItem || targetItem.categoryId === targetCat.id) continue;
                const updated = await supabaseRepo.updateItem(
                  params.userId,
                  targetItem,
                  nextCategories,
                  { categoryId: targetCat.id },
                );
                nextItems = nextItems.map((i) => (i.id === updated.id ? updated : i));
              }
            }
            appliedCount++;
            break;
          }

          case 'rename_category': {
            const sourceName = action.sourceCategoryNames?.[0]?.trim();
            const targetName = action.targetCategoryName?.trim();
            const sourceCat = findCategoryByName(sourceName);
            if (!sourceCat || !targetName || sourceCat.isSystemInbox) {
              failures.push(`Could not rename category "${sourceName || 'unknown'}".`);
              break;
            }
            const updatedCat = await supabaseRepo.updateCategory(params.userId, sourceCat.id, {
              name: targetName,
            });
            nextCategories = nextCategories.map((c) => (c.id === updatedCat.id ? updatedCat : c));
            appliedCount++;
            break;
          }

          case 'merge_categories': {
            const targetName = action.targetCategoryName?.trim();
            const sourceNames = (action.sourceCategoryNames || [])
              .map((n) => n.trim())
              .filter(Boolean);
            if (!targetName || sourceNames.length === 0) {
              failures.push('Merge proposal was missing target or source categories.');
              break;
            }
            const targetCat = await ensureCategory(
              targetName,
              action.newCategoryIcon || 'sparkles',
              action.newCategoryColor || '#8215F5',
            );

            for (const srcName of sourceNames) {
              const srcCat = findCategoryByName(srcName);
              if (!srcCat || srcCat.id === targetCat.id || srcCat.isSystemInbox) continue;
              // Reassign all items from srcCat -> targetCat in Supabase, then delete srcCat
              await supabaseRepo.deleteCategory(params.userId, srcCat.id, targetCat.id);
              nextItems = nextItems.map((it) =>
                it.categoryId === srcCat.id ? { ...it, categoryId: targetCat.id } : it,
              );
              nextCategories = nextCategories.filter((c) => c.id !== srcCat.id);
            }
            appliedCount++;
            break;
          }

          case 'reassign_items': {
            const targetName = action.targetCategoryName?.trim();
            if (!targetName || !action.itemIds?.length) {
              failures.push('Reassign proposal was missing target category or items.');
              break;
            }
            const targetCat = await ensureCategory(
              targetName,
              action.newCategoryIcon,
              action.newCategoryColor,
            );
            let moved = 0;
            for (const itemId of action.itemIds) {
              const item = nextItems.find((i) => i.id === itemId);
              if (!item || item.categoryId === targetCat.id) continue;
              const updated = await supabaseRepo.updateItem(params.userId, item, nextCategories, {
                categoryId: targetCat.id,
              });
              nextItems = nextItems.map((i) => (i.id === updated.id ? updated : i));
              moved++;
            }
            if (moved > 0) appliedCount++;
            break;
          }

          case 'delete_duplicate_items': {
            if (!action.itemIds?.length) {
              failures.push('No duplicate item IDs specified.');
              break;
            }
            let deleted = 0;
            for (const itemId of action.itemIds) {
              const exists = nextItems.find((i) => i.id === itemId);
              if (!exists) continue;
              await supabaseRepo.deleteItem(params.userId, itemId);
              nextItems = nextItems.filter((i) => i.id !== itemId);
              deleted++;
            }
            if (deleted > 0) appliedCount++;
            break;
          }

          case 'prioritize_items': {
            if (!action.itemIds?.length) {
              failures.push('No items selected to prioritize.');
              break;
            }
            let updatedAny = 0;
            for (const itemId of action.itemIds) {
              const item = nextItems.find((i) => i.id === itemId);
              if (!item) continue;
              const updated = await supabaseRepo.updateItem(params.userId, item, nextCategories, {
                isFavourite: action.markFavourite ?? true,
                dueAt: action.dueAt !== undefined ? action.dueAt : undefined,
                hasExplicitTime: action.dueAt ? true : undefined,
              });
              nextItems = nextItems.map((i) => (i.id === updated.id ? updated : i));
              updatedAny++;
            }
            if (updatedAny > 0) appliedCount++;
            break;
          }

          case 'reschedule_items': {
            if (!action.itemIds?.length || !action.dueAt) {
              failures.push('Reschedule action was missing items or a valid target date.');
              break;
            }
            const parsedDate = new Date(action.dueAt);
            if (Number.isNaN(parsedDate.getTime())) {
              failures.push('Proposed schedule date was invalid.');
              break;
            }
            const dueIso = parsedDate.toISOString();
            let rescheduled = 0;
            for (const itemId of action.itemIds) {
              const item = nextItems.find((i) => i.id === itemId);
              if (!item) continue;
              const updated = await supabaseRepo.updateItem(params.userId, item, nextCategories, {
                dueAt: dueIso,
                hasExplicitTime: true,
              });
              nextItems = nextItems.map((i) => (i.id === updated.id ? updated : i));
              rescheduled++;
            }
            if (rescheduled > 0) appliedCount++;
            break;
          }

          case 'create_habit': {
            const habitName = action.habitName?.trim();
            if (!habitName) {
              failures.push('Skipped creating a habit with an empty name.');
              break;
            }
            const exists = nextHabits.some(
              (h) => h.name.trim().toLowerCase() === habitName.toLowerCase(),
            );
            if (!exists) {
              const createdHabit = await assistantRepo.createHabit(params.userId, {
                name: habitName,
                targetDaysPerWeek: action.targetDaysPerWeek || 5,
                color: action.newCategoryColor || '#8215F5',
              });
              nextHabits = [...nextHabits, createdHabit];
            }
            appliedCount++;
            break;
          }

          default:
            failures.push(`Unsupported change type skipped.`);
        }
      } catch (err) {
        failures.push(
          err instanceof Error ? err.message : `Failed to apply "${action.description}".`,
        );
      }
    }

    return {
      categories: nextCategories,
      items: nextItems,
      habits: nextHabits,
      appliedCount,
      failures,
    };
  },
};
