import { Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Category, Item } from '../shared/types.ts';
import { ItemRow } from './ItemRow.tsx';

interface FavouritesViewProps {
  items: Item[];
  categories: Category[];
  timezone: string;
  onToggleComplete: (item: Item) => void;
  onToggleFavourite: (item: Item) => void;
  onEditItem: (item: Item) => void;
  onDeleteItem: (item: Item) => void;
  onSnooze: (reminderId: string, option: '15m' | '1h' | 'tomorrow') => void;
}

export function FavouritesView({
  items,
  categories,
  timezone,
  onToggleComplete,
  onToggleFavourite,
  onEditItem,
  onDeleteItem,
  onSnooze,
}: FavouritesViewProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | 'tasks' | 'ideas' | 'notes'>('all');
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const favItems = useMemo(() => {
    return items
      .filter((i) => i.isFavourite)
      .filter((i) => {
        if (typeFilter === 'tasks') return i.itemType === 'task' || i.itemType === 'reminder';
        if (typeFilter === 'ideas') return i.itemType === 'idea';
        if (typeFilter === 'notes') return i.itemType === 'note';
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [items, typeFilter]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">Favourites</h1>
        <p className="mt-1 text-xs text-ink-muted tabular-nums">
          {favItems.length} starred {favItems.length === 1 ? 'item' : 'items'}
        </p>
      </div>

      <div className="flex items-center gap-1.5">
        {(['all', 'tasks', 'ideas', 'notes'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTypeFilter(t)}
            className={`h-9 px-3.5 rounded-xl text-xs font-medium capitalize transition-colors cursor-pointer ${
              typeFilter === t
                ? 'bg-[#8215F5] text-white'
                : 'bg-surface border border-edge text-ink-muted hover:text-ink hover:border-edge-strong'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {favItems.length === 0 ? (
        <div className="rounded-2xl bg-surface border border-edge px-6 py-12 text-center">
          <div className="w-10 h-10 rounded-2xl bg-[#8215F5]/12 text-accent-soft mx-auto flex items-center justify-center mb-3">
            <Star className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-ink-soft">No favourites yet</p>
          <p className="mt-1 text-xs text-ink-muted">
            Tap the star icon on any task, idea, or note to keep important information right here.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {favItems.map((item) => (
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
