import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  AiRecommendation,
  Category,
  Item,
  RecommendationAction,
  RecommendationCategory,
} from '../shared/types.ts';

interface RecommendationCardProps {
  recommendation: AiRecommendation;
  categories: Category[];
  items: Item[];
  onApply: (rec: AiRecommendation) => Promise<void>;
  onSaveEdited: (rec: AiRecommendation) => Promise<void>;
  onRefineWithAi: (
    rec: AiRecommendation,
    instruction: string,
  ) => Promise<{ recommendation: AiRecommendation; assistantNote: string }>;
  onDismiss: (rec: AiRecommendation) => Promise<void>;
}

const CATEGORY_LABELS: Record<RecommendationCategory, string> = {
  category: 'Categories',
  task: 'Tasks',
  organization: 'Organization',
  productivity: 'Productivity',
  growth: 'Growth',
};

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function summarizeAction(action: RecommendationAction, itemMap: Map<string, Item>): string {
  if (action.description?.trim()) return action.description.trim();
  switch (action.type) {
    case 'merge_categories':
      return `Merge ${(action.sourceCategoryNames || []).join(', ')} into ${action.targetCategoryName || 'a single category'}`;
    case 'create_category':
      return `Create category "${action.targetCategoryName || 'New Category'}"`;
    case 'rename_category':
      return `Rename "${action.sourceCategoryNames?.[0] || 'category'}" to "${action.targetCategoryName || ''}"`;
    case 'reassign_items': {
      const count = action.itemIds?.length || 0;
      return `Move ${count} item${count === 1 ? '' : 's'} to ${action.targetCategoryName || 'target category'}`;
    }
    case 'delete_duplicate_items': {
      const count = action.itemIds?.length || 0;
      return `Remove ${count} duplicate item${count === 1 ? '' : 's'}`;
    }
    case 'prioritize_items': {
      const names = (action.itemIds || [])
        .map((id) => itemMap.get(id)?.title)
        .filter(Boolean)
        .slice(0, 3);
      return names.length
        ? `Star priority items: ${names.join(', ')}`
        : 'Highlight key priority tasks';
    }
    case 'reschedule_items': {
      const count = action.itemIds?.length || 0;
      return `Reschedule ${count} overdue item${count === 1 ? '' : 's'}`;
    }
    case 'create_habit':
      return `Start habit "${action.habitName || 'Daily routine'}" (${action.targetDaysPerWeek || 5} days/week)`;
    default:
      return 'Update workspace item';
  }
}

export function RecommendationCard({
  recommendation,
  categories,
  items,
  onApply,
  onSaveEdited,
  onRefineWithAi,
  onDismiss,
}: RecommendationCardProps) {
  const [mode, setMode] = useState<'view' | 'edit' | 'ask' | 'confirm'>('view');
  const [applying, setApplying] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [refining, setRefining] = useState(false);
  const [askText, setAskText] = useState('');
  const [assistantNote, setAssistantNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Editable draft copy of proposedChanges
  const [draftActions, setDraftActions] = useState<RecommendationAction[]>(
    recommendation.proposedChanges,
  );

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const isPending = recommendation.status === 'pending';

  const openEditMode = () => {
    setDraftActions(recommendation.proposedChanges.map((a) => ({ ...a })));
    setErrorMsg(null);
    setMode((prev) => (prev === 'edit' ? 'view' : 'edit'));
  };

  const openAskMode = () => {
    setErrorMsg(null);
    setMode((prev) => (prev === 'ask' ? 'view' : 'ask'));
  };

  const handleApplyClick = async (targetRec: AiRecommendation = recommendation) => {
    if (applying || targetRec.status !== 'pending') return;
    if (targetRec.isDestructive && mode !== 'confirm') {
      setMode('confirm');
      setErrorMsg(null);
      return;
    }
    setApplying(true);
    setErrorMsg(null);
    try {
      await onApply(targetRec);
      setMode('view');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not apply recommendation.');
    } finally {
      setApplying(false);
    }
  };

  const handleSaveDraft = async (andApply: boolean) => {
    setErrorMsg(null);
    const cleanedActions = draftActions.map((act) => {
      if (act.type === 'merge_categories') {
        const sources = (act.sourceCategoryNames || []).filter(Boolean);
        return {
          ...act,
          description: `Merge ${sources.join(', ')} into ${act.targetCategoryName || 'target category'}`,
        };
      }
      if (act.type === 'create_habit') {
        return {
          ...act,
          description: `Create habit "${act.habitName || 'New Habit'}" (${act.targetDaysPerWeek || 5} days/week)`,
        };
      }
      return act;
    });

    const updatedRec: AiRecommendation = {
      ...recommendation,
      proposedChanges: cleanedActions,
    };

    try {
      await onSaveEdited(updatedRec);
      if (andApply) {
        if (updatedRec.isDestructive) {
          setMode('confirm');
        } else {
          await handleApplyClick(updatedRec);
        }
      } else {
        setMode('view');
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save edits.');
    }
  };

  const handleAskSubmit = async () => {
    const trimmed = askText.trim();
    if (!trimmed || refining) return;
    setRefining(true);
    setErrorMsg(null);
    try {
      const res = await onRefineWithAi(recommendation, trimmed);
      setAssistantNote(res.assistantNote);
      setDraftActions(res.recommendation.proposedChanges);
      setAskText('');
      setMode('view');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not refine recommendation.');
    } finally {
      setRefining(false);
    }
  };

  const handleDismissClick = async () => {
    if (dismissing || !isPending) return;
    setDismissing(true);
    setErrorMsg(null);
    try {
      await onDismiss(recommendation);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not dismiss recommendation.');
    } finally {
      setDismissing(false);
    }
  };

  const updateDraftAction = (idx: number, patch: Partial<RecommendationAction>) => {
    setDraftActions((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  const toggleSourceCategory = (idx: number, catName: string) => {
    setDraftActions((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        const current = new Set(a.sourceCategoryNames || []);
        if (current.has(catName)) {
          current.delete(catName);
        } else {
          current.add(catName);
        }
        return { ...a, sourceCategoryNames: Array.from(current) };
      }),
    );
  };

  const toggleActionItem = (idx: number, itemId: string) => {
    setDraftActions((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        const current = new Set(a.itemIds || []);
        if (current.has(itemId)) {
          current.delete(itemId);
        } else {
          current.add(itemId);
        }
        return { ...a, itemIds: Array.from(current) };
      }),
    );
  };

  const nonSystemCategories = useMemo(
    () => categories.filter((c) => !c.isSystemInbox),
    [categories],
  );

  return (
    <article className="rounded-2xl bg-surface border border-edge p-4 space-y-3.5 transition-colors">
      {/* Header row */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-accent-soft">
              {CATEGORY_LABELS[recommendation.category] || 'Suggestion'}
            </span>
            {recommendation.isDestructive && isPending && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-500 dark:text-amber-400">
                <AlertTriangle className="w-3 h-3" />
                Requires confirmation
              </span>
            )}
            {recommendation.status === 'applied' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-500 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Applied
              </span>
            )}
            {recommendation.status === 'dismissed' && (
              <span className="text-[11px] font-medium text-ink-faint">Dismissed</span>
            )}
          </div>
          <h3 className="text-[15px] font-semibold text-ink leading-snug">
            {recommendation.title}
          </h3>
        </div>
      </div>

      {/* Summary */}
      {recommendation.summary && (
        <p className="text-xs sm:text-[13px] text-ink-soft leading-relaxed">
          {recommendation.summary}
        </p>
      )}

      {/* Assistant refinement note (after Ask AI) */}
      {assistantNote && (
        <div className="rounded-xl bg-[#8215F5]/10 border border-[#8215F5]/25 px-3 py-2 text-xs text-ink-soft flex items-start gap-2">
          <Sparkles className="w-3.5 h-3.5 text-accent-soft shrink-0 mt-0.5" />
          <p className="leading-relaxed">{assistantNote}</p>
        </div>
      )}

      {/* Why + Proposed changes + Benefit */}
      <div className="space-y-2.5 pt-1 border-t border-edge">
        {recommendation.reason && (
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
              Why Kova suggested this
            </p>
            <p className="mt-0.5 text-xs text-ink-muted leading-relaxed">{recommendation.reason}</p>
          </div>
        )}

        {recommendation.proposedChanges.length > 0 && (
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
              Proposed changes
            </p>
            <ul className="mt-1 space-y-1">
              {recommendation.proposedChanges.map((action, idx) => (
                <li
                  key={`${action.type}-${idx}`}
                  className="text-xs text-ink-soft flex items-start gap-2 leading-relaxed"
                >
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#8215F5] shrink-0 mt-1.5"
                  />
                  <span>{summarizeAction(action, itemMap)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {recommendation.expectedBenefit && (
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
              Expected benefit
            </p>
            <p className="mt-0.5 text-xs text-ink-muted leading-relaxed">
              {recommendation.expectedBenefit}
            </p>
          </div>
        )}
      </div>

      {/* Inline Edit Panel */}
      {mode === 'edit' && isPending && (
        <div className="rounded-xl bg-elevated/70 border border-edge-strong p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink">Customize proposed changes</p>
            <button
              type="button"
              onClick={() => setMode('view')}
              className="text-ink-muted hover:text-ink cursor-pointer"
              aria-label="Close editor"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {draftActions.map((action, idx) => (
            <div
              key={`${action.type}-edit-${idx}`}
              className="space-y-2.5 pt-2 first:pt-0 border-t first:border-t-0 border-edge"
            >
              <p className="text-[11px] font-medium text-accent-soft uppercase tracking-wider">
                {action.type.replace(/_/g, ' ')}
              </p>

              {(action.type === 'merge_categories' ||
                action.type === 'create_category' ||
                action.type === 'rename_category' ||
                action.type === 'reassign_items') && (
                <label className="block space-y-1">
                  <span className="text-[11px] text-ink-muted">Target category name</span>
                  <input
                    type="text"
                    value={action.targetCategoryName || ''}
                    onChange={(e) =>
                      updateDraftAction(idx, { targetCategoryName: e.target.value })
                    }
                    className="w-full h-9 rounded-lg bg-surface border border-edge-strong px-2.5 text-xs text-ink focus:outline-none focus:border-[#8215F5]"
                  />
                </label>
              )}

              {action.type === 'merge_categories' && nonSystemCategories.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] text-ink-muted">Categories to merge</span>
                  <div className="flex flex-wrap gap-1.5">
                    {nonSystemCategories.map((cat) => {
                      const selected = (action.sourceCategoryNames || []).some(
                        (n) => n.toLowerCase() === cat.name.toLowerCase(),
                      );
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => toggleSourceCategory(idx, cat.name)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#8215F5]/20 border-[#8215F5]/60 text-accent-soft'
                              : 'bg-surface border-edge text-ink-muted hover:text-ink'
                          }`}
                        >
                          {cat.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {(action.type === 'reassign_items' ||
                action.type === 'delete_duplicate_items' ||
                action.type === 'prioritize_items' ||
                action.type === 'reschedule_items') &&
                (action.itemIds?.length || 0) > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[11px] text-ink-muted">Included items</span>
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                      {(recommendation.proposedChanges[idx]?.itemIds || action.itemIds || []).map(
                        (itemId) => {
                          const found = itemMap.get(itemId);
                          const checked = (action.itemIds || []).includes(itemId);
                          return (
                            <label
                              key={itemId}
                              className="flex items-center gap-2 text-xs text-ink-soft cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleActionItem(idx, itemId)}
                                className="accent-[#8215F5] rounded"
                              />
                              <span className="truncate">{found?.title || itemId}</span>
                            </label>
                          );
                        },
                      )}
                    </div>
                  </div>
                )}

              {action.type === 'reschedule_items' && (
                <label className="block space-y-1">
                  <span className="text-[11px] text-ink-muted">New due date &amp; time</span>
                  <input
                    type="datetime-local"
                    value={toDatetimeLocalValue(action.dueAt)}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateDraftAction(idx, {
                        dueAt: val ? new Date(val).toISOString() : null,
                      });
                    }}
                    className="w-full h-9 rounded-lg bg-surface border border-edge-strong px-2.5 text-xs text-ink focus:outline-none focus:border-[#8215F5]"
                  />
                </label>
              )}

              {action.type === 'create_habit' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="sm:col-span-2 block space-y-1">
                    <span className="text-[11px] text-ink-muted">Habit name</span>
                    <input
                      type="text"
                      value={action.habitName || ''}
                      onChange={(e) => updateDraftAction(idx, { habitName: e.target.value })}
                      className="w-full h-9 rounded-lg bg-surface border border-edge-strong px-2.5 text-xs text-ink focus:outline-none focus:border-[#8215F5]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-ink-muted">Days / week</span>
                    <input
                      type="number"
                      min={1}
                      max={7}
                      value={action.targetDaysPerWeek || 5}
                      onChange={(e) =>
                        updateDraftAction(idx, {
                          targetDaysPerWeek: Math.max(1, Math.min(7, Number(e.target.value) || 5)),
                        })
                      }
                      className="w-full h-9 rounded-lg bg-surface border border-edge-strong px-2.5 text-xs text-ink focus:outline-none focus:border-[#8215F5]"
                    />
                  </label>
                </div>
              )}
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleSaveDraft(false)}
              className="h-8 px-3 rounded-lg bg-surface border border-edge-strong hover:bg-elevated text-xs font-medium text-ink transition-colors cursor-pointer"
            >
              Save edits
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleSaveDraft(true)}
              className="h-8 px-3.5 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Save &amp; Apply
            </button>
          </div>
        </div>
      )}

      {/* Inline Ask AI Refinement Panel */}
      {mode === 'ask' && isPending && (
        <div className="rounded-xl bg-elevated/70 border border-edge-strong p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink">Refine this recommendation with Kova AI</p>
            <button
              type="button"
              onClick={() => setMode('view')}
              className="text-ink-muted hover:text-ink cursor-pointer"
              aria-label="Close Ask AI"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-ink-muted">
            Tell Kova what to keep, rename, or exclude. Nothing changes until you click Apply.
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={askText}
              onChange={(e) => setAskText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAskSubmit();
                }
              }}
              placeholder="e.g. Keep YouTube separate, merge the other two"
              className="flex-1 min-w-0 h-9 rounded-lg bg-surface border border-edge-strong px-2.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
            />
            <button
              type="button"
              disabled={refining || !askText.trim()}
              onClick={() => void handleAskSubmit()}
              className="h-9 px-3 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {refining ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Update
            </button>
          </div>
        </div>
      )}

      {/* Destructive confirmation bar */}
      {mode === 'confirm' && isPending && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 space-y-2.5">
          <p className="text-xs text-ink font-medium">
            Confirm applying this change? It will update or remove items or categories in your
            workspace.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleApplyClick(recommendation)}
              className="h-8 px-3.5 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Confirm Apply
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={() => setMode('view')}
              className="h-8 px-3 rounded-lg bg-surface border border-edge-strong text-xs text-ink-soft hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {errorMsg && <p className="text-xs text-rose-500 dark:text-rose-400">{errorMsg}</p>}

      {/* Action buttons for pending recommendations */}
      {isPending && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={applying || dismissing}
            onClick={() => void handleApplyClick(recommendation)}
            className="h-8 px-3.5 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {applying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            Apply
          </button>

          <button
            type="button"
            disabled={applying || dismissing}
            onClick={openEditMode}
            className={`h-8 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              mode === 'edit'
                ? 'bg-elevated border-edge-strong text-ink'
                : 'bg-transparent border-edge hover:border-edge-strong text-ink-soft hover:text-ink'
            }`}
          >
            <Pencil className="w-3 h-3" />
            Edit
          </button>

          <button
            type="button"
            disabled={applying || dismissing}
            onClick={openAskMode}
            className={`h-8 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              mode === 'ask'
                ? 'bg-[#8215F5]/15 border-[#8215F5]/50 text-accent-soft'
                : 'bg-transparent border-edge hover:border-edge-strong text-ink-soft hover:text-ink'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            Ask AI
          </button>

          <button
            type="button"
            disabled={applying || dismissing}
            onClick={() => void handleDismissClick()}
            className="h-8 px-2.5 rounded-xl text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated transition-colors ml-auto cursor-pointer"
          >
            {dismissing ? 'Dismissing…' : 'Dismiss'}
          </button>
        </div>
      )}
    </article>
  );
}
