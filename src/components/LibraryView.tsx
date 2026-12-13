import { ArrowUpDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { useMemo } from 'react';
import { isItemOverdue } from '../lib/helpers.ts';
import type { Category, Item } from '../shared/types.ts';
import { ItemRow } from './ItemRow.tsx';

export type LibraryFilter =
  | 'all'
  | 'tasks'
  | 'ideas'
  | 'notes'
  | 'pending'
  | 'completed'
  | 'overdue';

export type LibrarySort = 'newest' | 'due' | 'title';

export interface LibraryState {
  search: string;
  filter: LibraryFilter;
  categoryId: string; // 'all' or category uuid
  sort: LibrarySort;
  voiceBanner?: string | null;
}

interface LibraryViewProps {
  items: Item[];
  categories: Category[];
  timezone: string;
  state: LibraryState;
  onChangeState: (next: Partial<LibraryState>) => void;
  onToggleComplete: (item: Item) => void;
  onToggleFavourite: (item: Item) => void;
  onEditItem: (item: Item) => void;
  onDeleteItem: (item: Item) => void;
  onSnooze: (reminderId: string, option: '15m' | '1h' | 'tomorrow') => void;
  onOpenQuickAdd: () => void;
}

const FILTER_TABS: Array<{ id: LibraryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'notes', label: 'Notes' },
  { id: 'pending', label: 'Pending' },
  { id: 'completed', label: 'Completed' },
  { id: 'overdue', label: 'Overdue' },
];

export function LibraryView({
  items,
  categories,
  timezone,
  state,
  onChangeState,
  onToggleComplete,
  onToggleFavourite,
  onEditItem,
  onDeleteItem,
  onSnooze,
  onOpenQuickAdd,
}: LibraryViewProps) {
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const filtered = useMemo(() => {
    const q = state.search.trim().toLowerCase();

    return items
      .filter((item) => {
        if (state.categoryId !== 'all' && item.categoryId !== state.categoryId) {
          return false;
        }
        switch (state.filter) {
          case 'tasks':
            if (item.itemType !== 'task' && item.itemType !== 'reminder') return false;
            break;
          case 'ideas':
            if (item.itemType !== 'idea') return false;
            break;
          case 'notes':
            if (item.itemType !== 'note') return false;
            break;
          case 'pending':
            if (item.status !== 'pending') return false;
            break;
          case 'completed':
            if (item.status !== 'completed') return false;
            break;
          case 'overdue':
            if (!isItemOverdue(item, timezone)) return false;
            break;
          case 'all':
          default:
            break;
        }
        if (q) {
          const catName = categoryMap.get(item.categoryId)?.name.toLowerCase() || '';
          const match =
            item.title.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            catName.includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Keep active work above completed work in the combined task views.
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        if (state.sort === 'title') {
          return a.title.localeCompare(b.title);
        }
        if (state.sort === 'due') {
          if (!a.dueAt && !b.dueAt) {
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          }
          if (!a.dueAt) return 1;
          if (!b.dueAt) return -1;
          return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [items, state, categoryMap, timezone]);

  const hasActiveFilter =
    state.search.trim() !== '' || state.filter !== 'all' || state.categoryId !== 'all';

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">Tasks</h1>
          <p className="mt-1 text-xs text-ink-muted tabular-nums">
            {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
            {hasActiveFilter ? ` matching filters · ${items.length} total` : ' saved'}
          </p>
        </div>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={() =>
              onChangeState({ search: '', filter: 'all', categoryId: 'all', voiceBanner: null })
            }
            className="text-xs font-medium text-accent-soft hover:text-ink transition-colors cursor-pointer"
          >
            Reset filters
          </button>
        )}
      </div>

      {state.voiceBanner && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#8215F5]/12 border border-[#8215F5]/30 px-4 py-2.5 text-xs text-accent-soft">
          <span>{state.voiceBanner}</span>
          <button
            type="button"
            onClick={() => onChangeState({ voiceBanner: null })}
            aria-label="Dismiss voice search banner"
            className="text-accent-soft hover:text-ink cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search + Category + Sort Row */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative w-full sm:flex-1">
          <Search className="w-4 h-4 text-ink-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={state.search}
            onChange={(e) => onChangeState({ search: e.target.value })}
            placeholder="Search by title, note, or category…"
            className="w-full h-11 pl-10 pr-9 rounded-xl bg-surface border border-edge-strong text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
          />
          {state.search && (
            <button
              type="button"
              onClick={() => onChangeState({ search: '' })}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:flex-none">
            <SlidersHorizontal className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={state.categoryId}
              onChange={(e) => onChangeState({ categoryId: e.target.value })}
              aria-label="Filter by category"
              className="w-full sm:w-auto h-11 pl-8 pr-7 rounded-xl bg-surface border border-edge-strong text-xs font-medium text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
            >
              <option value="all">All categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="relative flex-1 sm:flex-none">
            <ArrowUpDown className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={state.sort}
              onChange={(e) => onChangeState({ sort: e.target.value as LibrarySort })}
              aria-label="Sort items"
              className="w-full sm:w-auto h-11 pl-8 pr-7 rounded-xl bg-surface border border-edge-strong text-xs font-medium text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
            >
              <option value="newest">Newest first</option>
              <option value="due">Due date</option>
              <option value="title">Title A-Z</option>
            </select>
          </div>
        </div>
      </div>

      {/* Horizontal Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {FILTER_TABS.map((tab) => {
          const active = state.filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeState({ filter: tab.id })}
              className={`h-9 px-3.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#8215F5] text-white'
                  : 'bg-surface border border-edge text-ink-muted hover:text-ink hover:border-edge-strong'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Results List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-surface border border-edge px-6 py-12 text-center">
          <p className="text-sm font-medium text-ink-soft">
            {hasActiveFilter ? 'No matching items found' : 'No tasks or items yet'}
          </p>
          <p className="mt-1.5 text-xs text-ink-muted">
            {hasActiveFilter
              ? 'Try clearing your search or switching to a different filter.'
              : 'Add tasks, ideas, notes, or reminders and they will all be searchable here.'}
          </p>
          {!hasActiveFilter && (
            <button
              type="button"
              onClick={onOpenQuickAdd}
              className="mt-4 h-10 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium transition-colors cursor-pointer"
            >
              Capture your first item
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              category={categoryMap.get(item.categoryId)}
              timezone={timezone}
              onToggleComplete={onToggleComplete}
              onToggleFavourite={onToggleFavourite}
              onEdit={onEditItem}
              onDelete={onDeleteItem}
              onSnooze={onSnooze}
            />
          ))}
        </div>
      )}
    </div>
  );
}
