import {
  Bell,
  Calendar,
  Check,
  Clock,
  Loader2,
  Mic,
  Plus,
  Repeat,
  Sparkles,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useVoiceAssistant } from '../hooks/useVoiceAssistant.ts';
import { aiApi } from '../lib/api.ts';
import {
  getDateTimePartsInTimezone,
  zonedPartsToIso,
} from '../lib/dateTimeParts.ts';
import {
  CATEGORY_COLOR_SWATCHES,
  formatCreatedAt,
  formatFriendlyDue,
  suggestCategoryId,
} from '../lib/helpers.ts';
import type {
  Category,
  CategoryIconName,
  Item,
  ItemType,
  Profile,
  RecurrenceType,
  VoiceInterpretationResult,
} from '../shared/types.ts';
import { CATEGORY_ICON_OPTIONS, CategoryIcon } from './CategoryIcon.tsx';
import { DateTimePickerField } from './DateTimePickerField.tsx';
import { VoiceRecorderBar } from './VoiceRecorderBar.tsx';

interface QuickAddSheetProps {
  open: boolean;
  editingItem: Item | null;
  autoStartVoice?: boolean;
  defaultCategoryId?: string | null;
  defaultItemType?: ItemType;
  categories: Category[];
  items: Item[];
  profile: Profile;
  onClose: () => void;
  onSaveManual: (payload: {
    id?: string;
    title: string;
    description: string;
    itemType: ItemType;
    categoryId: string;
    isFavourite: boolean;
    dueAt: string | null;
    dueByAt: string | null;
    hasExplicitTime: boolean;
    recurrence: RecurrenceType;
    recurrenceIntervalDays: number | null;
    extraReminderTimes?: string[];
  }) => Promise<void>;
  onVoiceInterpretation: (
    result: VoiceInterpretationResult,
  ) => Promise<{ handled: boolean; keepOpenWithClarification?: string }>;
  onAddExtraReminder?: (itemId: string, scheduledAt: string) => Promise<void>;
  onDeleteReminder?: (reminderId: string) => Promise<void>;
  onDeleteItem?: (item: Item) => Promise<void>;
  onCreateCategory?: (data: {
    name: string;
    icon: CategoryIconName;
    color: string;
  }) => Promise<Category | null>;
}

const ITEM_TYPES: Array<{ id: ItemType; label: string }> = [
  { id: 'task', label: 'Task' },
  { id: 'idea', label: 'Idea' },
  { id: 'note', label: 'Note' },
  { id: 'reminder', label: 'Reminder' },
];

const RECURRENCE_OPTIONS: Array<{ id: RecurrenceType; label: string }> = [
  { id: 'none', label: 'No repeat' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'custom', label: 'Custom' },
];

export function QuickAddSheet({
  open,
  editingItem,
  autoStartVoice = false,
  defaultCategoryId = null,
  defaultItemType = 'task',
  categories,
  items,
  profile,
  onClose,
  onSaveManual,
  onVoiceInterpretation,
  onAddExtraReminder,
  onDeleteReminder,
  onDeleteItem,
  onCreateCategory,
}: QuickAddSheetProps) {
  const inboxCat =
    categories.find((c) => c.isSystemInbox || c.name.toLowerCase() === 'inbox') || categories[0];

  const [itemType, setItemType] = useState<ItemType>('task');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [showDescription, setShowDescription] = useState(false);
  const [categoryId, setCategoryId] = useState<string>(inboxCat?.id || '');
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [suggestedCatId, setSuggestedCatId] = useState<string | null>(null);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatIcon, setNewCatIcon] = useState<CategoryIconName>('folder');
  const [newCatColor, setNewCatColor] = useState<string>(CATEGORY_COLOR_SWATCHES[0]);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [newCatError, setNewCatError] = useState<string | null>(null);
  const [dueAtIso, setDueAtIso] = useState<string | null>(null);
  const [dueByDate, setDueByDate] = useState('');
  const [showDueByPicker, setShowDueByPicker] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [recurrence, setRecurrence] = useState<RecurrenceType>('none');
  const [customInterval, setCustomInterval] = useState(3);
  const [isFavourite, setIsFavourite] = useState(false);
  const [extraReminderIso, setExtraReminderIso] = useState<string | null>(null);
  const [pendingExtraReminders, setPendingExtraReminders] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [clarification, setClarification] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const newCatInputRef = useRef<HTMLInputElement | null>(null);
  const titleRef = useRef(title);
  titleRef.current = title;
  const autoStartedRef = useRef(false);

  const runAiInterpretation = useCallback(
    async (spokenText: string) => {
      setAiBusy(true);
      setFormError(null);
      setClarification(null);
      try {
        const { interpretation } = await aiApi.interpretCommand({
          transcript: spokenText,
          timezone: profile.timezone || 'Asia/Kolkata',
          voiceLanguage: profile.voiceLanguage || 'auto',
          categories,
          recentItems: items,
        });
        const outcome = await onVoiceInterpretation(interpretation);
        if (outcome.handled) {
          onClose();
          return;
        }
        if (interpretation.itemType) setItemType(interpretation.itemType);
        if (interpretation.title) setTitle(interpretation.title);
        else if (!titleRef.current) setTitle(spokenText);
        if (interpretation.description) {
          setDescription(interpretation.description);
          setShowDescription(true);
        }
        if (interpretation.categoryName) {
          const matched = categories.find(
            (c) => c.name.toLowerCase() === interpretation.categoryName!.toLowerCase(),
          );
          if (matched) {
            setCategoryId(matched.id);
            setCategoryTouched(true);
          }
        }
        if (interpretation.dueAt) {
          setDueAtIso(interpretation.dueAt);
          setShowSchedule(true);
        }
        if (interpretation.recurrence) {
          setRecurrence(interpretation.recurrence);
          if (interpretation.recurrenceIntervalDays) {
            setCustomInterval(interpretation.recurrenceIntervalDays);
          }
        }
        if (interpretation.isFavourite) {
          setIsFavourite(true);
        }
        if (outcome.keepOpenWithClarification) {
          setClarification(outcome.keepOpenWithClarification);
        }
      } catch (err: unknown) {
        setFormError(
          err instanceof Error
            ? err.message
            : 'Could not process voice command. You can save manually below.',
        );
        if (!titleRef.current) setTitle(spokenText);
      } finally {
        setAiBusy(false);
      }
    },
    [categories, items, onClose, onVoiceInterpretation, profile.timezone, profile.voiceLanguage],
  );

  const voice = useVoiceAssistant({
    language: profile.voiceLanguage,
    captureMode: profile.voiceCaptureMode,
    onTranscriptReady: runAiInterpretation,
  });

  useEffect(() => {
    if (!open) {
      autoStartedRef.current = false;
      voice.cancelListening();
      return;
    }

    setFormError(null);
    setClarification(null);
    setExtraReminderIso(null);
    setPendingExtraReminders([]);
    setAddingCategory(false);
    setNewCatName('');
    setNewCatIcon('folder');
    setNewCatColor(CATEGORY_COLOR_SWATCHES[0]);
    setNewCatError(null);

    if (editingItem) {
      setItemType(editingItem.itemType);
      setTitle(editingItem.title);
      setDescription(editingItem.description || '');
      setShowDescription(Boolean(editingItem.description));
      setCategoryId(editingItem.categoryId || inboxCat?.id || '');
      setCategoryTouched(true);
      setSuggestedCatId(null);
      setDueAtIso(editingItem.dueAt ?? null);
      setDueByDate(editingItem.dueByAt ? new Intl.DateTimeFormat('en-CA', { timeZone: profile.timezone || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(editingItem.dueByAt)) : '');
      setShowDueByPicker(Boolean(editingItem.dueByAt));
      setShowSchedule(Boolean(editingItem.dueAt || editingItem.itemType === 'reminder'));
      const firstRem = editingItem.reminders?.[0];
      setRecurrence(firstRem?.recurrence || 'none');
      setCustomInterval(firstRem?.recurrenceIntervalDays || 3);
      setIsFavourite(editingItem.isFavourite);
    } else {
      setItemType(defaultItemType);
      setTitle('');
      setDescription('');
      setShowDescription(false);
      // Preserve the exact category context passed by the caller.
      // The caller supplies a category ID from the loaded Categories list;
      // do not discard it through a second lookup and silently fall back to Inbox.
      const initialCat = defaultCategoryId || inboxCat?.id || '';
      setCategoryId(initialCat);
      setCategoryTouched(Boolean(defaultCategoryId));
      setSuggestedCatId(null);
      setDueAtIso(null);
      setDueByDate('');
      setShowDueByPicker(false);
      setShowSchedule(defaultItemType === 'reminder');
      setRecurrence('none');
      setCustomInterval(3);
      setIsFavourite(false);

      if (autoStartVoice && !autoStartedRef.current) {
        autoStartedRef.current = true;
        const timer = window.setTimeout(() => {
          void voice.startListening();
        }, 120);
        return () => window.clearTimeout(timer);
      } else {
        const timer = window.setTimeout(() => {
          titleInputRef.current?.focus();
        }, 80);
        return () => window.clearTimeout(timer);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingItem?.id, autoStartVoice, defaultCategoryId, defaultItemType]);

  useEffect(() => {
    // A category explicitly supplied by the Categories screen always wins.
    // On the first render categoryTouched is still false until the open effect
    // runs, so checking only categoryTouched lets this effect overwrite the
    // requested category with Inbox during that initial render.
    if (editingItem || categoryTouched || defaultCategoryId) return;
    const suggested = suggestCategoryId(`${title} ${description}`, categories);
    setSuggestedCatId(suggested);
    if (suggested) {
      setCategoryId(suggested);
    } else if (inboxCat) {
      setCategoryId(inboxCat.id);
    }
  }, [title, description, categories, categoryTouched, editingItem, inboxCat, defaultCategoryId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const tz = profile.timezone || 'Asia/Kolkata';

  const applyQuickPreset = (preset: 'evening' | 'tomorrow10' | 'nextMon') => {
    const now = new Date();
    const nowParts = getDateTimePartsInTimezone(now, tz);
    const baseUtc = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day));

    let hour24 = 18;
    if (preset === 'evening') {
      hour24 = 18;
      const eveningIso = zonedPartsToIso(
        {
          year: baseUtc.getUTCFullYear(),
          month: baseUtc.getUTCMonth() + 1,
          day: baseUtc.getUTCDate(),
          hour24: 18,
          minute: 0,
        },
        tz,
      );
      if (new Date(eveningIso).getTime() < now.getTime()) {
        baseUtc.setUTCDate(baseUtc.getUTCDate() + 1);
      }
    } else if (preset === 'tomorrow10') {
      baseUtc.setUTCDate(baseUtc.getUTCDate() + 1);
      hour24 = 10;
    } else {
      const daysUntilMon = ((8 - baseUtc.getUTCDay()) % 7) || 7;
      baseUtc.setUTCDate(baseUtc.getUTCDate() + daysUntilMon);
      hour24 = 9;
    }

    const iso = zonedPartsToIso(
      {
        year: baseUtc.getUTCFullYear(),
        month: baseUtc.getUTCMonth() + 1,
        day: baseUtc.getUTCDate(),
        hour24,
        minute: 0,
      },
      tz,
    );
    setDueAtIso(iso);
    setShowSchedule(true);
  };

  const handleAddExtraReminder = async () => {
    if (!extraReminderIso) return;
    const parsed = new Date(extraReminderIso);
    if (Number.isNaN(parsed.getTime())) return;
    const iso = parsed.toISOString();
    if (editingItem && onAddExtraReminder) {
      await onAddExtraReminder(editingItem.id, iso);
    } else {
      setPendingExtraReminders((prev) => [...prev, iso]);
    }
    setExtraReminderIso(null);
  };

  const handleInlineCreateCategory = async () => {
    if (!onCreateCategory || creatingCategory) return;
    const trimmed = newCatName.trim();
    if (!trimmed) {
      setNewCatError('Please enter a category name.');
      return;
    }
    const existing = categories.find((c) => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      setCategoryId(existing.id);
      setCategoryTouched(true);
      setSuggestedCatId(null);
      setAddingCategory(false);
      setNewCatName('');
      setNewCatError(null);
      return;
    }
    setCreatingCategory(true);
    setNewCatError(null);
    try {
      const created = await onCreateCategory({
        name: trimmed,
        icon: newCatIcon,
        color: newCatColor,
      });
      if (created) {
        setCategoryId(created.id);
        setCategoryTouched(true);
        setSuggestedCatId(null);
      }
      setAddingCategory(false);
      setNewCatName('');
      setNewCatIcon('folder');
      setNewCatColor(CATEGORY_COLOR_SWATCHES[0]);
    } catch (err: unknown) {
      setNewCatError(err instanceof Error ? err.message : 'Could not create category.');
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('Please enter a title.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      let dueIso: string | null = null;
      if (dueAtIso) {
        const parsedDue = new Date(dueAtIso);
        if (Number.isNaN(parsedDue.getTime())) {
          setFormError('Please pick a valid date and time.');
          setSaving(false);
          return;
        }
        dueIso = parsedDue.toISOString();
      }
      let dueByIso: string | null = null;
      if (dueByDate) {
        const [year, month, day] = dueByDate.split('-').map(Number);
        const deadline = new Date(year, month - 1, day, 23, 59, 59, 999);
        if (Number.isNaN(deadline.getTime())) throw new Error('Please choose a valid deadline date.');
        dueByIso = deadline.toISOString();
      }
      await onSaveManual({
        id: editingItem?.id,
        title: title.trim(),
        description: description.trim(),
        itemType,
        categoryId: categoryId || inboxCat?.id || '',
        isFavourite,
        dueAt: dueIso,
        dueByAt: dueByIso,
        hasExplicitTime: Boolean(dueIso),
        recurrence: dueIso ? recurrence : 'none',
        recurrenceIntervalDays: dueIso && recurrence === 'custom' ? customInterval : null,
        extraReminderTimes: pendingExtraReminders,
      });
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Could not save item.');
    } finally {
      setSaving(false);
    }
  };

  const voiceBusy = voice.isBusy || aiBusy;

  return (
    <div
      className="quick-add-overlay fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4 overscroll-contain"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingItem ? 'Edit item' : 'Quick Add'}
        className="quick-add-panel w-full sm:max-w-[520px] max-h-[92vh] overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-3xl bg-surface border border-edge-strong shadow-2xl pb-safe"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-edge-strong" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-edge">
          <h2 className="font-display text-base font-semibold text-ink">
            {editingItem ? 'Edit item' : 'Quick capture'}
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsFavourite((v) => !v)}
              aria-label={isFavourite ? 'Remove from favourites' : 'Mark as favourite'}
              className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                isFavourite
                  ? 'text-accent-soft bg-[#8215F5]/15'
                  : 'text-ink-muted hover:text-ink hover:bg-tint'
              }`}
            >
              <Star className="w-4 h-4" fill={isFavourite ? 'currentColor' : 'none'} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-ink-muted hover:text-ink hover:bg-tint transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Manual / Review Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Type selector */}
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-canvas border border-edge">
            {ITEM_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setItemType(t.id);
                  if (t.id === 'reminder') setShowSchedule(true);
                }}
                className={`h-9 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  itemType === t.id
                    ? 'bg-elevated text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Title input with integrated Speak to Kova mic button at the right corner */}
          <div>
            <div className="relative">
              <input
                ref={titleInputRef}
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  voice.isListening
                    ? 'Listening… speak in English, Hindi, or Hinglish'
                    : itemType === 'idea'
                      ? 'Capture an idea…'
                      : itemType === 'note'
                        ? 'Write a note title…'
                        : itemType === 'reminder'
                          ? 'What should I remind you about?'
                          : 'What needs to be done?'
                }
                className={`w-full h-[52px] pl-4 rounded-xl bg-canvas border text-[15px] text-ink placeholder:text-ink-faint focus:outline-none transition-colors ${
                  voice.isListening
                    ? 'border-[#8215F5]/70'
                    : 'border-edge-strong focus:border-[#8215F5]'
                } ${
                  editingItem
                    ? 'pr-4'
                    : title.trim().length > 4
                      ? 'pr-[92px]'
                      : 'pr-[54px]'
                }`}
              />

              {!editingItem && (
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                  {title.trim().length > 4 && (
                    <button
                      type="button"
                      disabled={voiceBusy}
                      onClick={() => void runAiInterpretation(title.trim())}
                      title="Parse with AI (extract date, category & recurrence)"
                      aria-label="Parse natural language command with AI"
                      className="w-8 h-8 rounded-lg bg-[#8215F5]/15 hover:bg-[#8215F5]/30 text-accent-soft flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {aiBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={voiceBusy}
                    onClick={() => {
                      if (voice.isListening) {
                        voice.stopListening();
                      } else {
                        void voice.startListening();
                      }
                    }}
                    title={
                      voice.isListening
                        ? 'Stop listening'
                        : 'Speak to Kova (English, Hindi & Hinglish · Auto-saves when clear)'
                    }
                    aria-label={voice.isListening ? 'Stop listening' : 'Speak to Kova'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-all duration-150 cursor-pointer ${
                      voice.isListening
                        ? 'bg-rose-500 hover:bg-rose-600 text-white shadow-[0_0_18px_rgba(244,63,94,0.45)]'
                        : 'bg-[#8215F5] hover:bg-[#9333FA] text-white shadow-[0_4px_14px_rgba(130,21,245,0.4)]'
                    } disabled:opacity-60`}
                  >
                    {voiceBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : voice.isListening ? (
                      <Square className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Active Voice Recorder / Live Transcript / Clarification */}
            {!editingItem && (
              <div className="mt-2.5 space-y-2">
                <VoiceRecorderBar
                  stage={voice.stage}
                  liveTranscript={voice.liveTranscript}
                  audioLevel={voice.audioLevel}
                  elapsedSeconds={voice.elapsedSeconds}
                  activeEngine={voice.activeEngine}
                  error={voice.error}
                  externalBusyLabel={aiBusy ? 'Understanding your command…' : null}
                  onStop={voice.stopListening}
                  onCancel={voice.cancelListening}
                  onRetry={() => void voice.startListening()}
                  onDismissError={voice.dismissError}
                />

                {clarification && (
                  <div className="rounded-xl bg-[#8215F5]/12 border border-[#8215F5]/30 px-3 py-2.5 text-xs text-ink">
                    <span className="font-semibold text-accent-soft">Quick check: </span>
                    {clarification}
                  </div>
                )}
              </div>
            )}

            {!showDescription ? (
              <div className="mt-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowDescription(true)}
                  className="text-xs text-ink-muted hover:text-accent-soft transition-colors cursor-pointer"
                >
                  + Add description or notes
                </button>
                {!editingItem && !voice.isListening && !voiceBusy && (
                  <span className="text-[11px] text-ink-faint">
                    Speak in EN, HI &amp; Hinglish
                  </span>
                )}
              </div>
            ) : (
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional details…"
                className="mt-2.5 w-full p-3.5 rounded-xl bg-canvas border border-edge-strong text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5] resize-none"
              />
            )}
          </div>

          {/* Category selection */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-ink-muted">Category</span>
              {suggestedCatId && !categoryTouched && (
                <span className="text-[11px] font-medium text-accent-soft">Auto-suggested</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {categories.map((cat) => {
                const selected = categoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setCategoryId(cat.id);
                      setCategoryTouched(true);
                      setSuggestedCatId(null);
                    }}
                    className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                      selected
                        ? 'bg-[#8215F5]/15 border-[#8215F5]/60 text-ink'
                        : 'bg-canvas border-edge text-ink-muted hover:text-ink hover:border-edge-strong'
                    }`}
                  >
                    <CategoryIcon
                      name={cat.icon}
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: cat.color }}
                    />
                    <span>{cat.name}</span>
                  </button>
                );
              })}

              {onCreateCategory && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !addingCategory;
                    setAddingCategory(next);
                    setNewCatError(null);
                    if (next) {
                      window.setTimeout(() => newCatInputRef.current?.focus(), 50);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium border border-dashed transition-colors whitespace-nowrap cursor-pointer ${
                    addingCategory
                      ? 'bg-[#8215F5]/12 border-[#8215F5]/60 text-accent-soft'
                      : 'bg-canvas/60 border-edge-strong text-ink-muted hover:text-ink hover:border-[#8215F5]/50'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add category</span>
                </button>
              )}
            </div>

            {addingCategory && onCreateCategory && (
              <div className="mt-2.5 rounded-2xl bg-surface-sub border border-edge-strong p-3 space-y-2.5">
                <div className="flex items-center gap-2">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${newCatColor}22` }}
                  >
                    <CategoryIcon
                      name={newCatIcon}
                      className="w-4 h-4"
                      style={{ color: newCatColor }}
                    />
                  </div>
                  <input
                    ref={newCatInputRef}
                    type="text"
                    value={newCatName}
                    onChange={(e) => {
                      setNewCatName(e.target.value);
                      if (newCatError) setNewCatError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleInlineCreateCategory();
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setAddingCategory(false);
                        setNewCatError(null);
                      }
                    }}
                    placeholder="New category name…"
                    maxLength={40}
                    className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-surface border border-edge-strong text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                  />
                  <button
                    type="button"
                    disabled={creatingCategory || !newCatName.trim()}
                    onClick={() => void handleInlineCreateCategory()}
                    className="h-9 px-3 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                  >
                    {creatingCategory ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Add</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingCategory(false);
                      setNewCatError(null);
                    }}
                    aria-label="Cancel adding category"
                    className="w-9 h-9 rounded-xl text-ink-muted hover:text-ink hover:bg-tint flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Color swatches */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {CATEGORY_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setNewCatColor(swatch)}
                      aria-label={`Select color ${swatch}`}
                      className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                        newCatColor === swatch
                          ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface-sub scale-105'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: swatch }}
                    >
                      {newCatColor === swatch && <Check className="w-3 h-3 text-white" />}
                    </button>
                  ))}
                </div>

                {/* Icon selector */}
                <div className="flex flex-wrap items-center gap-1">
                  {CATEGORY_ICON_OPTIONS.map((opt) => (
                    <button
                      key={opt.name}
                      type="button"
                      onClick={() => setNewCatIcon(opt.name)}
                      title={opt.label}
                      aria-label={opt.label}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                        newCatIcon === opt.name
                          ? 'bg-[#8215F5]/18 text-accent-soft border border-[#8215F5]/50'
                          : 'bg-surface border border-edge text-ink-muted hover:text-ink'
                      }`}
                    >
                      <CategoryIcon name={opt.name} className="w-3.5 h-3.5" />
                    </button>
                  ))}
                </div>

                {newCatError && (
                  <p className="text-[11px] text-rose-500 dark:text-rose-400">{newCatError}</p>
                )}
              </div>
            )}
          </div>

          {/* Date, Time & Recurrence (Optional) */}
          <div>
            {!showSchedule ? (
              <button
                type="button"
                onClick={() => setShowSchedule(true)}
                className="inline-flex items-center gap-2 h-9 px-3 rounded-xl bg-canvas border border-edge-strong text-xs font-medium text-ink-soft hover:text-ink transition-colors cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5 text-accent-soft" />
                <span>Add date &amp; reminder (optional)</span>
              </button>
            ) : (
              <div className="rounded-2xl bg-surface-sub border border-edge p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft">
                    <Clock className="w-3.5 h-3.5 text-accent-soft" />
                    Date &amp; reminder time
                  </span>
                  <div className="flex items-center gap-2">
                    {itemType === 'task' && (
                      <button
                        type="button"
                        onClick={() => setShowDueByPicker((value) => !value)}
                        aria-expanded={showDueByPicker}
                        className="h-8 px-3 rounded-lg border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        {dueByDate ? `Due by · ${dueByDate}` : 'Due by'}
                      </button>
                    )}
                    {dueAtIso && (
                      <button
                        type="button"
                        onClick={() => {
                          setDueAtIso(null);
                          setRecurrence('none');
                        }}
                        className="text-[11px] text-ink-muted hover:text-rose-500 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick presets */}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyQuickPreset('evening')}
                    className="h-8 px-2.5 rounded-lg bg-elevated hover:bg-elevated-hover text-[11px] font-medium text-ink-soft cursor-pointer"
                  >
                    Today 6:00 PM
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickPreset('tomorrow10')}
                    className="h-8 px-2.5 rounded-lg bg-elevated hover:bg-elevated-hover text-[11px] font-medium text-ink-soft cursor-pointer"
                  >
                    Tomorrow 10:00 AM
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickPreset('nextMon')}
                    className="h-8 px-2.5 rounded-lg bg-elevated hover:bg-elevated-hover text-[11px] font-medium text-ink-soft cursor-pointer"
                  >
                    Next Mon 9:00 AM
                  </button>
                </div>

                {itemType === 'task' && showDueByPicker && (
                  <div className="rounded-xl border border-edge bg-canvas p-3 space-y-2">
                    <label htmlFor="task-due-by" className="block text-xs font-medium text-ink-soft">Task deadline <span className="text-ink-faint font-normal">(not a reminder)</span></label>
                    <div className="flex items-center gap-2">
                      <input id="task-due-by" type="date" value={dueByDate} min={new Date().toLocaleDateString('en-CA')} onChange={(e) => setDueByDate(e.target.value)} className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-surface-sub border border-edge-strong text-sm text-ink focus:outline-none focus:border-[#8215F5]" />
                      {dueByDate && <button type="button" onClick={() => setDueByDate('')} className="text-xs text-ink-muted hover:text-rose-500">Clear</button>}
                    </div>
                    <p className="text-[11px] text-ink-muted">Deadline time is 11:59 PM by default.</p>
                  </div>
                )}

                <DateTimePickerField
                  value={dueAtIso}
                  timezone={tz}
                  onChange={setDueAtIso}
                />

                {dueAtIso && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-1.5 text-xs text-ink-muted">
                      <Repeat className="w-3.5 h-3.5 text-accent-soft" />
                      <span>Repeat</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {RECURRENCE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setRecurrence(opt.id)}
                          className={`h-8 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            recurrence === opt.id
                              ? 'bg-[#8215F5] text-white'
                              : 'bg-elevated text-ink-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {recurrence === 'custom' && (
                      <div className="flex items-center gap-2 pt-1 text-xs text-ink-soft">
                        <span>Every</span>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={customInterval}
                          onChange={(e) =>
                            setCustomInterval(Math.max(1, Number.parseInt(e.target.value, 10) || 1))
                          }
                          className="w-16 h-8 px-2 rounded-lg bg-surface border border-edge-strong text-center text-ink tabular-nums"
                        />
                        <span>days</span>
                      </div>
                    )}

                    {/* Multiple reminders support */}
                    <div className="pt-2 border-t border-edge space-y-2">
                      <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
                        <Bell className="w-3 h-3" />
                        Additional reminders
                      </span>

                      {editingItem?.reminders &&
                        editingItem.reminders.slice(1).map((rem) => (
                          <div
                            key={rem.id}
                            className="flex items-center justify-between text-xs text-ink-soft bg-surface border border-edge rounded-lg px-3 py-1.5"
                          >
                            <span className="tabular-nums">
                              {formatFriendlyDue(rem.scheduledAt, true, profile.timezone)}
                            </span>
                            {onDeleteReminder && (
                              <button
                                type="button"
                                onClick={() => void onDeleteReminder(rem.id)}
                                className="text-ink-muted hover:text-rose-500 cursor-pointer"
                                aria-label="Remove reminder"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}

                      {pendingExtraReminders.map((iso, idx) => (
                        <div
                          key={`${iso}-${idx}`}
                          className="flex items-center justify-between text-xs text-ink-soft bg-surface border border-edge rounded-lg px-3 py-1.5"
                        >
                          <span className="tabular-nums">
                            {formatFriendlyDue(iso, true, profile.timezone)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingExtraReminders((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-ink-muted hover:text-rose-500 cursor-pointer"
                            aria-label="Remove reminder"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <DateTimePickerField
                            value={extraReminderIso}
                            timezone={tz}
                            compact
                            onChange={setExtraReminderIso}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleAddExtraReminder()}
                          disabled={!extraReminderIso}
                          className="h-9 px-3 rounded-lg bg-elevated hover:bg-elevated-hover disabled:opacity-40 text-xs font-medium text-ink inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {formError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
              {formError}
            </p>
          )}

          {/* Creation and completion metadata, kept clear of the action buttons */}
          {editingItem && (
            <div className="flex items-center justify-between gap-3 mt-2 mb-1 px-1">
              <span
                className="text-[9px] font-medium tracking-[0.025em] text-ink-faint/75 tabular-nums"
                title={`Created ${new Date(editingItem.createdAt).toLocaleString()}`}
              >
                CR · {formatCreatedAt(editingItem.createdAt, tz)}
              </span>
              {editingItem.completedAt && (
                <span
                  className="text-[9px] font-medium tracking-[0.025em] text-ink-faint/75 tabular-nums text-right"
                  title={`Completed ${new Date(editingItem.completedAt).toLocaleString()}`}
                >
                  DN · {formatCreatedAt(editingItem.completedAt, tz)}
                </span>
              )}
            </div>
          )}

          {/* Footer actions */}
          <div className="flex items-center justify-between gap-3 pt-2">
            {editingItem && onDeleteItem ? (
              <button
                type="button"
                onClick={async () => {
                  await onDeleteItem(editingItem);
                  onClose();
                }}
                className="h-11 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete</span>
              </button>
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={saving || !title.trim()}
              className="flex-1 sm:flex-none sm:min-w-[160px] h-11 px-5 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-45 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>
                    {editingItem
                      ? 'Save changes'
                      : `Save ${itemType.charAt(0).toUpperCase() + itemType.slice(1)}`}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
