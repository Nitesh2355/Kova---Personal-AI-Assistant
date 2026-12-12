import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  FolderPlus,
  FolderX,
  Loader2,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  AiActionExecutionResponse,
  AiActionProposalBundle,
  AiActionProposalStatus,
  AiActionType,
  AiProposedAction,
} from '../shared/types.ts';

interface AiActionApprovalCardProps {
  proposal: AiActionProposalBundle;
  status: AiActionProposalStatus;
  executionOutcome?: AiActionExecutionResponse | null;
  onApply: (approvedActionIds: string[]) => Promise<void>;
  onCancel: () => void;
}

function getActionMeta(type: AiActionType): {
  label: string;
  badgeClass: string;
  icon: typeof Plus;
} {
  switch (type) {
    case 'CREATE':
      return {
        label: 'Create',
        badgeClass:
          'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
        icon: Plus,
      };
    case 'UPDATE':
      return {
        label: 'Update',
        badgeClass: 'bg-[#8215F5]/12 text-[#8215F5] dark:text-[#C490FF] border-[#8215F5]/25',
        icon: Pencil,
      };
    case 'DELETE':
      return {
        label: 'Delete',
        badgeClass: 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/25',
        icon: Trash2,
      };
    case 'CREATE_CATEGORY':
      return {
        label: 'New Category',
        badgeClass:
          'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
        icon: FolderPlus,
      };
    case 'UPDATE_CATEGORY':
      return {
        label: 'Update Category',
        badgeClass: 'bg-[#8215F5]/12 text-[#8215F5] dark:text-[#C490FF] border-[#8215F5]/25',
        icon: Pencil,
      };
    case 'DELETE_CATEGORY':
      return {
        label: 'Delete Category',
        badgeClass: 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/25',
        icon: FolderX,
      };
  }
}

export function AiActionApprovalCard({
  proposal,
  status,
  executionOutcome,
  onApply,
  onCancel,
}: AiActionApprovalCardProps) {
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setExcludedIds([]);
    setLocalError(null);
  }, [proposal.proposalId]);

  const isMultiAction = proposal.actions.length > 1;
  const isPending = status === 'pending';
  const isApplying = status === 'applying';
  const isFinalized = status === 'applied' || status === 'partial' || status === 'cancelled';

  const selectedActions = useMemo(
    () => proposal.actions.filter((a) => !excludedIds.includes(a.actionId)),
    [proposal.actions, excludedIds],
  );

  const selectedActionIds = useMemo(
    () => selectedActions.map((a) => a.actionId),
    [selectedActions],
  );

  const hasSelectedDestructive = useMemo(
    () => selectedActions.some((a) => a.isDestructive),
    [selectedActions],
  );

  const allSelectedDestructive = useMemo(
    () => selectedActions.length > 0 && selectedActions.every((a) => a.isDestructive),
    [selectedActions],
  );

  const resultMap = useMemo(() => {
    const map = new Map<string, AiActionExecutionResponse['results'][number]>();
    for (const r of executionOutcome?.results || []) {
      map.set(r.actionId, r);
    }
    return map;
  }, [executionOutcome]);

  const toggleActionIncluded = (actionId: string) => {
    if (!isPending) return;
    setLocalError(null);
    setExcludedIds((prev) =>
      prev.includes(actionId) ? prev.filter((id) => id !== actionId) : [...prev, actionId],
    );
  };

  const handleApplyClick = async () => {
    if (!isPending || selectedActionIds.length === 0) return;
    setLocalError(null);
    try {
      await onApply(selectedActionIds);
    } catch (err: unknown) {
      setLocalError(
        err instanceof Error ? err.message : 'Could not apply changes. Please try again.',
      );
    }
  };

  const renderActionRow = (action: AiProposedAction) => {
    const meta = getActionMeta(action.type);
    const Icon = meta.icon;
    const isExcluded = excludedIds.includes(action.actionId);
    const result = resultMap.get(action.actionId);

    return (
      <div
        key={action.actionId}
        className={`rounded-xl border p-3 transition-opacity ${
          isExcluded
            ? 'border-edge bg-canvas/40 opacity-55'
            : action.isDestructive && isPending
              ? 'border-rose-500/30 bg-rose-500/[0.04]'
              : 'border-edge bg-canvas/75'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold uppercase tracking-wider ${meta.badgeClass}`}
              >
                <Icon className="w-3 h-3" />
                {meta.label}
              </span>
              <span className="text-[11px] font-medium text-ink-muted truncate">
                {action.destinationLabel}
              </span>
            </div>

            <p className="text-[13px] font-semibold text-ink leading-snug break-words">
              {action.recordTitle}
            </p>
          </div>

          {isMultiAction && isPending && (
            <button
              type="button"
              onClick={() => toggleActionIncluded(action.actionId)}
              aria-label={isExcluded ? `Include ${action.recordTitle}` : `Skip ${action.recordTitle}`}
              className={`h-7 px-2 rounded-lg border text-[11px] font-medium shrink-0 transition-colors cursor-pointer ${
                isExcluded
                  ? 'border-[#8215F5]/40 text-accent-soft hover:bg-[#8215F5]/10'
                  : 'border-edge text-ink-muted hover:text-ink hover:bg-elevated'
              }`}
            >
              {isExcluded ? 'Include' : 'Skip'}
            </button>
          )}
        </div>

        {/* Exact affected target records for DELETE / bulk DELETE */}
        {action.targets && action.targets.length > 0 && (action.type === 'DELETE' || action.type === 'DELETE_CATEGORY') && (
          <div className="mt-2 pt-2 border-t border-edge/70 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
              Affected record{action.targets.length === 1 ? '' : 's'} ({action.targets.length})
            </p>
            <ul className="space-y-1">
              {action.targets.map((target) => (
                <li
                  key={target.id}
                  className="text-xs text-ink-soft flex items-center justify-between gap-2 rounded-lg bg-surface/80 border border-edge/60 px-2.5 py-1.5"
                >
                  <span className="font-medium text-ink truncate">{target.title}</span>
                  {target.subtitle && (
                    <span className="text-[11px] text-ink-faint shrink-0 truncate max-w-[48%]">
                      {target.subtitle}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Field diffs / details */}
        {action.diffs.length > 0 && (
          <div className="mt-2 pt-2 border-t border-edge/70 space-y-1.5">
            {action.diffs.map((diff, idx) => {
              const isBeforeAfter = diff.before !== null && diff.after !== null;
              return (
                <div
                  key={`${action.actionId}-${diff.field}-${idx}`}
                  className="text-xs leading-relaxed flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-2"
                >
                  <span className="text-[11px] font-medium text-ink-faint shrink-0 sm:w-24">
                    {diff.label}
                  </span>
                  <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5 break-words">
                    {isBeforeAfter ? (
                      <>
                        <span className="line-through text-ink-faint">{diff.before}</span>
                        <ArrowRight className="w-3 h-3 text-ink-faint shrink-0" />
                        <span className="font-medium text-ink">{diff.after}</span>
                      </>
                    ) : diff.after !== null ? (
                      <span className="text-ink-soft font-medium">{diff.after}</span>
                    ) : diff.before !== null ? (
                      <span className="text-rose-600 dark:text-rose-400 line-through">
                        {diff.before}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Per-action execution outcome */}
        {result && (
          <div
            className={`mt-2.5 pt-2 border-t border-edge/70 flex items-center gap-1.5 text-xs ${
              result.ok
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {result.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <XCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="break-words">{result.message}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`mt-2.5 rounded-2xl border overflow-hidden ${
        status === 'applied'
          ? 'border-emerald-500/30 bg-emerald-500/[0.04]'
          : status === 'partial'
            ? 'border-amber-500/35 bg-amber-500/[0.04]'
            : status === 'cancelled'
              ? 'border-edge bg-surface/60 opacity-80'
              : proposal.hasDestructiveActions
                ? 'border-rose-500/35 bg-surface'
                : 'border-[#8215F5]/35 bg-surface'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-edge/80 flex items-center justify-between gap-2 bg-elevated/40">
        <div className="flex items-center gap-2 min-w-0">
          {status === 'applied' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : status === 'partial' ? (
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
          ) : status === 'cancelled' ? (
            <XCircle className="w-4 h-4 text-ink-faint shrink-0" />
          ) : proposal.hasDestructiveActions ? (
            <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0" />
          ) : (
            <Check className="w-4 h-4 text-[#8215F5] shrink-0" />
          )}

          <span className="text-xs font-semibold text-ink truncate">
            {status === 'applied'
              ? 'Changes applied'
              : status === 'partial'
                ? 'Partially applied'
                : status === 'cancelled'
                  ? 'Proposal cancelled'
                  : isApplying
                    ? 'Applying changes…'
                    : 'Review & approve changes'}
          </span>
        </div>

        <span className="text-[11px] font-medium text-ink-faint shrink-0 tabular-nums">
          {proposal.actions.length} action{proposal.actions.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Body */}
      <div className="p-3 space-y-2.5">
        {isPending && hasSelectedDestructive && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Includes permanent deletion. Verify the affected records below before confirming.
            </span>
          </div>
        )}

        <div className="space-y-2">{proposal.actions.map(renderActionRow)}</div>

        {localError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
            {localError}
          </div>
        )}

        {isFinalized && executionOutcome?.summary && status !== 'cancelled' && (
          <p className="text-xs text-ink-muted leading-relaxed px-0.5">
            {executionOutcome.summary}
          </p>
        )}

        {status === 'cancelled' && (
          <p className="text-xs text-ink-faint px-0.5">
            Cancelled — no changes were made to your workspace.
          </p>
        )}
      </div>

      {/* Action footer */}
      {(isPending || isApplying) && (
        <div className="px-3 pb-3 pt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isApplying}
            onClick={onCancel}
            className="h-9 px-3.5 rounded-xl bg-canvas hover:bg-elevated border border-edge-strong text-xs font-medium text-ink-soft hover:text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel</span>
          </button>

          <button
            type="button"
            disabled={isApplying || selectedActionIds.length === 0}
            onClick={() => void handleApplyClick()}
            className={`h-9 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 ${
              allSelectedDestructive
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-[#8215F5] hover:bg-[#9333FA]'
            }`}
          >
            {isApplying ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Applying…</span>
              </>
            ) : allSelectedDestructive ? (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {selectedActionIds.length > 1
                    ? `Confirm Delete (${selectedActionIds.length})`
                    : 'Confirm Delete'}
                </span>
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>
                  {isMultiAction
                    ? `Apply Selected (${selectedActionIds.length})`
                    : 'Apply'}
                </span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
