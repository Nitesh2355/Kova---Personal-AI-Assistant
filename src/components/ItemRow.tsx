import {
  Bell,
  Check,
  Clock,
  FileText,
  Lightbulb,
  MoreHorizontal,
  Repeat,
  Star,
  Trash2,
  Pencil,
} from 'lucide-react';
import { memo, useState } from 'react';
import {
  formatCreatedAt,
  formatFriendlyDue,
  formatRecurrenceLabel,
  isItemOverdue,
} from '../lib/helpers.ts';
import type { Category, Item } from '../shared/types.ts';

interface ItemRowProps {
  item: Item;
  category?: Category;
  timezone: string;
  onToggleComplete: (item: Item) => void;
  onToggleFavourite: (item: Item) => void;
  onEdit: (item: Item) => void;
  onDelete: (item: Item) => void;
  onSnooze?: (reminderId: string, option: '15m' | '1h' | 'tomorrow') => void;
  compact?: boolean;
}

export const ItemRow = memo(function ItemRow({
  item,
  category,
  timezone,
  onToggleComplete,
  onToggleFavourite,
  onEdit,
  onDelete,
  onSnooze,
  compact = false,
}: ItemRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const isCompleted = item.status === 'completed';
  const overdue = isItemOverdue(item, timezone);
  const dueText = formatFriendlyDue(item.dueAt, item.hasExplicitTime, timezone);
  const deadlineText = item.itemType === 'task' && item.dueByAt
    ? formatFriendlyDue(item.dueByAt, false, timezone)
    : '';
  const primaryReminder = item.reminders?.[0];
  const recurrenceText = formatRecurrenceLabel(
    primaryReminder?.recurrence,
    primaryReminder?.recurrenceIntervalDays,
  );
  const isCheckable = item.itemType === 'task' || item.itemType === 'reminder' || item.itemType === 'idea';

  const typeLabel =
    item.itemType === 'idea'
      ? 'Idea'
      : item.itemType === 'note'
        ? 'Note'
        : item.itemType === 'reminder'
          ? 'Reminder'
          : 'Task';

  return (
    <div
      className={`group relative flex items-start gap-3 rounded-2xl bg-surface border border-edge hover:border-edge-strong transition-colors duration-150 ${
        compact ? 'px-3.5 pt-3 pb-7' : 'px-4 pt-3.5 pb-7'
      }`}
    >
      {/* Left control: Checkbox for task/reminder, subtle icon for idea/note */}
      {isCheckable ? (
        <button
          type="button"
          onClick={() => onToggleComplete(item)}
          aria-label={
            isCompleted ? `Mark "${item.title}" as pending` : `Mark "${item.title}" completed`
          }
          className={`mt-0.5 w-6 h-6 rounded-full border flex items-center justify-center shrink-0 transition-all duration-150 cursor-pointer ${
            isCompleted
              ? 'bg-[#8215F5] border-[#8215F5] text-white'
              : overdue
                ? 'border-rose-500/70 hover:border-rose-400 bg-transparent'
                : 'border-ink-faint hover:border-[#8215F5] bg-transparent'
          }`}
        >
          {isCompleted && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onEdit(item)}
          aria-label={`Open ${typeLabel.toLowerCase()} "${item.title}"`}
          className="mt-0.5 w-6 h-6 rounded-lg bg-tint text-accent-soft flex items-center justify-center shrink-0 cursor-pointer"
        >
          {item.itemType === 'idea' ? (
            <Lightbulb className="w-3.5 h-3.5" />
          ) : (
            <FileText className="w-3.5 h-3.5" />
          )}
        </button>
      )}

      {/* Middle content */}
      <div
        onClick={() => onEdit(item)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onEdit(item);
          }
        }}
        className="flex-1 min-w-0 cursor-pointer focus-visible:outline-none"
      >
        <p
          className={`text-[15px] leading-snug font-medium break-words ${
            isCompleted ? 'line-through text-ink-faint' : 'text-ink'
          }`}
        >
          {item.itemType === 'idea' && (
            <Lightbulb className="inline-block w-3.5 h-3.5 mr-1.5 -mt-0.5 text-accent-soft" aria-label="Idea" />
          )}
          {item.title}
        </p>

        {item.description && !compact && (
          <p className="mt-1 text-[13px] leading-relaxed text-ink-muted line-clamp-2">
            {item.description}
          </p>
        )}

        {/* Clean unboxed metadata separated by typographic dots */}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-muted tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-ink-soft">
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: category?.color || '#8A8A9F' }}
              aria-hidden="true"
            />
            {category?.name || 'Inbox'}
          </span>

          {!isCheckable && (
            <>
              <span aria-hidden="true" className="text-ink-faint">
                ·
              </span>
              <span>{typeLabel}</span>
            </>
          )}

          {dueText && (
            <>
              <span aria-hidden="true" className="text-ink-faint">
                ·
              </span>
              <span
                className={`inline-flex max-w-full flex-nowrap items-center gap-1 whitespace-nowrap text-[12px] leading-none tabular-nums ${
                  overdue && !isCompleted
                    ? 'text-rose-500 dark:text-rose-400 font-medium'
                    : isCompleted
                      ? 'text-ink-faint'
                      : 'text-accent-soft'
                }`}
              >
                {item.itemType === 'reminder' ? (
                  <Bell className="w-3 h-3 shrink-0 self-center" />
                ) : (
                  <Clock className="w-3 h-3 shrink-0 self-center" />
                )}
                <span className="whitespace-nowrap">{overdue && !isCompleted ? `Overdue · ${dueText}` : dueText}</span>
              </span>
            </>
          )}

          {deadlineText && (
            <>
              <span aria-hidden="true" className="text-ink-faint">·</span>
              <span className={`inline-flex items-center gap-1 text-[12px] tabular-nums ${overdue && !isCompleted ? 'text-rose-500 dark:text-rose-400 font-medium' : 'text-ink-muted'}`}>
                <Clock className="w-3 h-3" /> Due by {deadlineText}
              </span>
            </>
          )}
          {recurrenceText && (
            <>
              <span aria-hidden="true" className="text-ink-faint">
                ·
              </span>
              <span className="inline-flex items-center gap-1 text-ink-muted">
                <Repeat className="w-3 h-3" />
                {recurrenceText}
              </span>
            </>
          )}

          {item.reminders && item.reminders.length > 1 && (
            <>
              <span aria-hidden="true" className="text-ink-faint">
                ·
              </span>
              <span className="text-ink-muted">{item.reminders.length} reminders</span>
            </>
          )}
        </div>

      </div>

      {/* Original creation / completion timestamps, anchored to card edges */}
      <div className="pointer-events-none absolute bottom-2 left-4 right-4 flex items-center justify-between gap-2">
        {isCompleted && (
          <span
            className="text-[9px] font-medium tracking-[0.035em] text-ink-faint/75 tabular-nums"
            title={`Created ${new Date(item.createdAt).toLocaleString()}`}
          >
            CR · {formatCreatedAt(item.createdAt, timezone)}
          </span>
        )}
        <span
          className="ml-auto text-[9px] font-medium tracking-[0.035em] text-ink-faint/75 tabular-nums text-right"
          title={isCompleted && item.completedAt
            ? `Completed ${new Date(item.completedAt).toLocaleString()}`
            : `Created ${new Date(item.createdAt).toLocaleString()}`}
        >
          {isCompleted && item.completedAt
            ? `DN · ${formatCreatedAt(item.completedAt, timezone)}`
            : formatCreatedAt(item.createdAt, timezone)}
        </span>
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={() => onToggleFavourite(item)}
          aria-label={item.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
          className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
            item.isFavourite
              ? 'text-accent-soft hover:bg-tint-hover'
              : 'text-ink-faint hover:text-ink hover:bg-tint'
          }`}
        >
          <Star className="w-4 h-4" fill={item.isFavourite ? 'currentColor' : 'none'} />
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="More actions"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-ink-faint hover:text-ink hover:bg-tint transition-colors cursor-pointer"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setMenuOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute right-0 top-10 z-30 w-48 rounded-xl bg-surface border border-edge-strong shadow-xl py-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(item);
                  }}
                  className="w-full px-3.5 py-2 text-left text-ink hover:bg-tint flex items-center gap-2.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-ink-muted" />
                  Edit details
                </button>

                {primaryReminder && !isCompleted && onSnooze && (
                  <>
                    <div className="my-1 border-t border-edge" />
                    <div className="px-3.5 py-1 text-[11px] font-medium text-ink-muted">
                      Snooze reminder
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onSnooze(primaryReminder.id, '15m');
                      }}
                      className="w-full px-3.5 py-1.5 text-left text-ink-soft hover:bg-tint flex items-center gap-2.5 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5 text-accent-soft" />
                      In 15 minutes
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onSnooze(primaryReminder.id, '1h');
                      }}
                      className="w-full px-3.5 py-1.5 text-left text-ink-soft hover:bg-tint flex items-center gap-2.5 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5 text-accent-soft" />
                      In 1 hour
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onSnooze(primaryReminder.id, 'tomorrow');
                      }}
                      className="w-full px-3.5 py-1.5 text-left text-ink-soft hover:bg-tint flex items-center gap-2.5 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5 text-accent-soft" />
                      Tomorrow, 9:00 AM
                    </button>
                  </>
                )}

                <div className="my-1 border-t border-edge" />
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete(item);
                  }}
                  className="w-full px-3.5 py-2 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-2.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
});
