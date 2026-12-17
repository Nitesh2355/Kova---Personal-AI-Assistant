import { ArrowLeft, CalendarDays, Check, Grid2X2, LayoutList, Loader2, Pencil, Plus, Rows3, Trash2, X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useModalBackHandler } from '../hooks/useModalBackHandler.ts';
import { CATEGORY_COLOR_SWATCHES } from '../lib/helpers.ts';
import type { Category, CategoryIconName, Item } from '../shared/types.ts';
import { CATEGORY_ICON_OPTIONS, CategoryIcon } from './CategoryIcon.tsx';
import { ItemRow } from './ItemRow.tsx';

interface CategoriesViewProps {
  categories: Category[];
  items: Item[];
  timezone: string;
  selectedCategoryId: string | null;
  onSelectCategory: (id: string | null) => void;
  onCreateCategory: (data: {
    name: string;
    icon: CategoryIconName;
    color: string;
  }) => Promise<void>;
  onUpdateCategory: (
    id: string,
    data: { name?: string; icon?: CategoryIconName; color?: string },
  ) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  onOpenQuickAddInCategory: (categoryId: string) => void;
  onToggleComplete: (item: Item) => void;
  onToggleFavourite: (item: Item) => void;
  onEditItem: (item: Item) => void;
  onDeleteItem: (item: Item) => void;
  onSnooze: (reminderId: string, option: '15m' | '1h' | 'tomorrow') => void;
  onOpenEvents: () => void;
}

export function CategoriesView({
  categories,
  items,
  timezone,
  selectedCategoryId,
  onSelectCategory,
  onCreateCategory,
  onUpdateCategory,
  onDeleteCategory,
  onOpenQuickAddInCategory,
  onToggleComplete,
  onToggleFavourite,
  onEditItem,
  onDeleteItem,
  onSnooze,
  onOpenEvents,
}: CategoriesViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<CategoryIconName>('folder');
  const [color, setColor] = useState(CATEGORY_COLOR_SWATCHES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list' | 'compact'>(() => {
    try { return (localStorage.getItem('kova-categories-view') as 'grid' | 'list' | 'compact') || 'grid'; } catch { return 'grid'; }
  });
  const changeViewMode = (mode: 'grid' | 'list' | 'compact') => { setViewMode(mode); try { localStorage.setItem('kova-categories-view', mode); } catch { /* storage unavailable */ } };

  useModalBackHandler(modalOpen, 'category-modal', () => setModalOpen(false));

  const selectedCategory = useMemo(
    () =>
      selectedCategoryId ? categories.find((c) => c.id === selectedCategoryId) || null : null,
    [categories, selectedCategoryId],
  );

  const categoryStats = useMemo(() => {
    const map = new Map<string, { total: number; pending: number; ideas: number }>();
    for (const item of items) {
      let entry = map.get(item.categoryId);
      if (!entry) {
        entry = { total: 0, pending: 0, ideas: 0 };
        map.set(item.categoryId, entry);
      }
      entry.total++;
      if (item.status === 'pending') entry.pending++;
      if (item.itemType === 'idea') entry.ideas++;
    }
    return map;
  }, [items]);

  // Show categories with the most open (pending) tasks first.
  // Completed items never affect the ranking; ties retain the user's configured order.
  const sortedCategories = useMemo(() => {
    return [...categories].sort((a, b) => {
      const countA = categoryStats.get(a.id)?.pending ?? 0;
      const countB = categoryStats.get(b.id)?.pending ?? 0;
      return countB - countA || a.sortOrder - b.sortOrder;
    });
  }, [categories, categoryStats]);

  const selectedCategoryItems = useMemo(() => {
    if (!selectedCategory) return [];
    return items
      .filter((i) => i.categoryId === selectedCategory.id)
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [items, selectedCategory]);

  const openCreateModal = () => {
    setEditingCat(null);
    setName('');
    setIcon('folder');
    setColor(CATEGORY_COLOR_SWATCHES[0]);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (cat: Category) => {
    setEditingCat(cat);
    setName(cat.name);
    setIcon(cat.icon);
    setColor(cat.color);
    setError(null);
    setModalOpen(true);
  };

  const handleSaveCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Category name is required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editingCat) {
        await onUpdateCategory(editingCat.id, {
          name: editingCat.isSystemInbox ? editingCat.name : name.trim(),
          icon,
          color,
        });
      } else {
        await onCreateCategory({ name: name.trim(), icon, color });
      }
      setModalOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save category.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    setBusy(true);
    try {
      await onDeleteCategory(id);
      if (selectedCategoryId === id) onSelectCategory(null);
      setConfirmDeleteId(null);
    } finally {
      setBusy(false);
    }
  };

  // Detail view for a selected category
  if (selectedCategory) {
    const catItems = selectedCategoryItems;
    const catStats = categoryStats.get(selectedCategory.id);

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectCategory(null)}
            className="inline-flex items-center gap-2 text-sm text-ink-muted hover:text-ink transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>All categories</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openEditModal(selectedCategory)}
              className="h-9 px-3 rounded-xl bg-surface hover:bg-elevated border border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit
            </button>
            <button
              type="button"
              onClick={() => onOpenQuickAddInCategory(selectedCategory.id)}
              className="h-9 px-3.5 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add task
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3.5">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: `${selectedCategory.color}20` }}
          >
            <CategoryIcon
              name={selectedCategory.icon}
              className="w-6 h-6"
              style={{ color: selectedCategory.color }}
            />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold text-ink">
              {selectedCategory.name}
            </h1>
            <p className="text-xs text-ink-muted tabular-nums">
              {catStats?.pending ?? 0} active · {catItems.length} total
            </p>
          </div>
        </div>

        {catItems.length === 0 ? (
          <div className="rounded-2xl bg-surface border border-edge px-6 py-10 text-center">
            <p className="text-sm font-medium text-ink-soft">
              Nothing in {selectedCategory.name} yet
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              Capture a task, idea, or note here to keep this area organized.
            </p>
            <button
              type="button"
              onClick={() => onOpenQuickAddInCategory(selectedCategory.id)}
              className="mt-4 h-10 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium cursor-pointer"
            >
              Add to {selectedCategory.name}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {catItems.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                category={selectedCategory}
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

        {renderCategoryModal()}
      </div>
    );
  }

  function renderCategoryModal() {
    if (!modalOpen) return null;
    return (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setModalOpen(false);
        }}
      >
        <div className="w-full sm:max-w-[440px] rounded-t-3xl sm:rounded-3xl bg-surface border border-edge-strong p-5 pb-safe shadow-2xl">
          <div className="flex items-center justify-between pb-3 border-b border-edge">
            <h2 className="font-display text-base font-semibold text-ink">
              {editingCat ? 'Edit category' : 'New category'}
            </h2>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label="Close"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSaveCategory} className="mt-4 space-y-4">
            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1.5">Name</label>
              <input
                type="text"
                required
                disabled={Boolean(editingCat?.isSystemInbox)}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Fitness, Podcast, Side Project"
                className="w-full h-11 px-3.5 rounded-xl bg-canvas border border-edge-strong text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5] disabled:opacity-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-2">Color</label>
              <div className="flex flex-wrap gap-2">
                {CATEGORY_COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setColor(swatch)}
                    aria-label={`Select color ${swatch}`}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                      color === swatch
                        ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface scale-105'
                        : ''
                    }`}
                    style={{ backgroundColor: swatch }}
                  >
                    {color === swatch && <Check className="w-3.5 h-3.5 text-white" />}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-2">Icon</label>
              <div className="grid grid-cols-8 gap-1.5">
                {CATEGORY_ICON_OPTIONS.map((opt) => (
                  <button
                    key={opt.name}
                    type="button"
                    onClick={() => setIcon(opt.name)}
                    title={opt.label}
                    aria-label={opt.label}
                    className={`h-10 rounded-xl flex items-center justify-center border transition-colors cursor-pointer ${
                      icon === opt.name
                        ? 'bg-[#8215F5]/20 border-[#8215F5] text-accent-soft'
                        : 'bg-canvas border-edge text-ink-muted hover:text-ink'
                    }`}
                  >
                    <CategoryIcon name={opt.name} className="w-4 h-4" />
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <span>{editingCat ? 'Save changes' : 'Create category'}</span>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
            Categories
          </h1>
          <p className="mt-1 text-xs text-ink-muted">
            Organize every area of your life with unlimited custom categories
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="h-10 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New category
        </button>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">View categories</p>
        <div className="inline-flex items-center gap-1 rounded-xl border border-edge bg-surface p-1" aria-label="Category viewing mode">
          <button type="button" onClick={() => changeViewMode('grid')} aria-label="Grid view" aria-pressed={viewMode === 'grid'} className={viewMode === 'grid' ? 'h-8 w-9 rounded-lg bg-[#8215F5] text-white flex items-center justify-center' : 'h-8 w-9 rounded-lg text-ink-muted flex items-center justify-center'}><Grid2X2 className="w-4 h-4" /></button>
          <button type="button" onClick={() => changeViewMode('list')} aria-label="List view" aria-pressed={viewMode === 'list'} className={viewMode === 'list' ? 'h-8 w-9 rounded-lg bg-[#8215F5] text-white flex items-center justify-center' : 'h-8 w-9 rounded-lg text-ink-muted flex items-center justify-center'}><LayoutList className="w-4 h-4" /></button>
          <button type="button" onClick={() => changeViewMode('compact')} aria-label="Compact view" aria-pressed={viewMode === 'compact'} className={viewMode === 'compact' ? 'h-8 w-9 rounded-lg bg-[#8215F5] text-white flex items-center justify-center' : 'h-8 w-9 rounded-lg text-ink-muted flex items-center justify-center'}><Rows3 className="w-4 h-4" /></button>
        </div>
      </div>
      <button type="button" onClick={onOpenEvents} className="w-full rounded-2xl bg-surface border border-[#8215F5]/35 hover:border-[#8215F5] p-4 flex items-center gap-3 text-left transition-colors">
        <span className="w-11 h-11 rounded-2xl bg-[#8215F5]/15 text-[#a855f7] flex items-center justify-center"><CalendarDays className="w-5 h-5" /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ink">Events</span><span className="block text-xs text-ink-muted mt-1">View and manage your events</span></span>
        <span className="text-xs font-medium text-accent-soft">Open →</span>
      </button>
      <div className={viewMode === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3' : viewMode === 'compact' ? 'grid grid-cols-2 gap-3' : 'flex flex-col gap-2'}>
        {sortedCategories.map((cat) => {
          const stats = categoryStats.get(cat.id);
          const totalCount = stats?.total ?? 0;
          const pendingCount = stats?.pending ?? 0;
          const ideasCount = stats?.ideas ?? 0;
          const confirmingDelete = confirmDeleteId === cat.id;

          return (
            <div
              key={cat.id}
              className={viewMode === 'grid' ? 'rounded-2xl bg-surface border border-edge hover:border-edge-strong p-4 transition-colors flex flex-col justify-between gap-4' : viewMode === 'list' ? 'rounded-2xl bg-surface border border-edge hover:border-edge-strong p-3 transition-colors flex flex-row items-center justify-between gap-3' : 'aspect-square min-w-0 rounded-2xl bg-surface border border-edge hover:border-edge-strong p-3 transition-colors flex flex-col justify-between gap-3'}
            >
              <button
                type="button"
                onClick={() => onSelectCategory(cat.id)}
                className={'flex text-left min-w-0 cursor-pointer ' + (viewMode === 'compact' ? 'w-full flex-col items-start gap-3' : 'items-center gap-3.5 ' + (viewMode === 'grid' ? 'w-full' : 'flex-1'))}
              >
                <div
                  className={(viewMode === 'compact' ? 'w-11 h-11 rounded-xl' : 'w-11 h-11 rounded-2xl') + ' flex items-center justify-center shrink-0'}
                  style={{ backgroundColor: `${cat.color}20` }}
                >
                  <CategoryIcon name={cat.icon} className={viewMode === 'compact' ? 'w-5 h-5' : 'w-5 h-5'} style={{ color: cat.color }} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className={(viewMode === 'compact' ? 'text-sm whitespace-normal break-words' : 'text-[15px] truncate') + ' font-semibold text-ink'}>{cat.name}</h2>
                  <p className="mt-1 text-xs text-ink-muted tabular-nums">
                    {pendingCount} active
                    {ideasCount > 0 ? ` · ${ideasCount} ideas` : ''} · {totalCount} total
                  </p>
                </div>
              </button>

              {confirmingDelete ? (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-2.5 text-xs">
                  <p className="text-rose-700 dark:text-rose-200">
                    Delete “{cat.name}”? Existing items move safely to Inbox.
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmDelete(cat.id)}
                      className="h-8 px-3 rounded-lg bg-rose-500 hover:bg-rose-600 text-white font-medium cursor-pointer"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="h-8 px-3 rounded-lg bg-elevated text-ink-soft cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className={'flex items-center justify-between ' + (viewMode === 'grid' ? 'pt-2 border-t border-edge' : viewMode === 'compact' ? 'w-full pt-2 border-t border-edge gap-1' : 'shrink-0 gap-2')}>
                  <button
                    type="button"
                    onClick={() => onOpenQuickAddInCategory(cat.id)}
                    className="text-xs font-medium text-accent-soft hover:text-ink inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add task
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(cat)}
                      aria-label={`Edit ${cat.name}`}
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-tint cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {!cat.isSystemInbox && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(cat.id)}
                        aria-label={`Delete ${cat.name}`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {renderCategoryModal()}
    </div>
  );
}
