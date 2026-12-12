import {
  Bell,
  BellRing,
  Calendar,
  Check,
  Clock,
  Link2,
  Loader2,
  MapPin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  format12HourTime,
  formatMaterialDateHeadline,
  formatShortDateTrigger,
  getDateTimePartsInTimezone,
  getTodayPartsInTimezone,
  MONTH_NAMES_SHORT,
  pad2,
  type ZonedDateParts,
  type ZonedTimeParts,
} from '../lib/dateTimeParts.ts';
import {
  computeEventReminderAt,
  EVENT_REMINDER_PRESETS,
  parseEventDateParts,
  parseEventTimeParts,
  type SaveEventInput,
} from '../lib/eventsRepository.ts';
import type { EventLink, EventReminderPreset, KovaEvent } from '../shared/types.ts';
import { deriveLinkLabel, validateSafeHttpUrl } from '../shared/urlValidation.ts';
import { DateTimePickerField } from './DateTimePickerField.tsx';
import { MaterialDatePickerDialog } from './MaterialDatePickerDialog.tsx';
import { MaterialTimePickerDialog } from './MaterialTimePickerDialog.tsx';

interface EventFormModalProps {
  open: boolean;
  editingEvent: KovaEvent | null;
  timezone: string;
  notificationPermission: NotificationPermission | 'unsupported';
  onRequestNotifications: () => Promise<NotificationPermission | 'unsupported'>;
  onClose: () => void;
  onSave: (input: SaveEventInput, editingId?: string) => Promise<void>;
  onDelete?: (event: KovaEvent) => Promise<void>;
}

export function EventFormModal({
  open,
  editingEvent,
  timezone,
  notificationPermission,
  onRequestNotifications,
  onClose,
  onSave,
  onDelete,
}: EventFormModalProps) {
  const tz = timezone || 'Asia/Kolkata';

  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [dateParts, setDateParts] = useState<ZonedDateParts>(() => getTodayPartsInTimezone(tz));
  const [timeParts, setTimeParts] = useState<ZonedTimeParts | null>(null);
  const [reminderPreset, setReminderPreset] = useState<EventReminderPreset>('none');
  const [customReminderIso, setCustomReminderIso] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [links, setLinks] = useState<EventLink[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [requestingNotif, setRequestingNotif] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setLinkError(null);
    setNewLinkLabel('');
    setNewLinkUrl('');
    setConfirmDelete(false);
    setDatePickerOpen(false);
    setTimePickerOpen(false);

    if (editingEvent) {
      setTitle(editingEvent.title);
      setLocation(editingEvent.location || '');
      setDateParts(parseEventDateParts(editingEvent.eventDate) || getTodayPartsInTimezone(tz));
      setTimeParts(parseEventTimeParts(editingEvent.eventTime));
      setReminderPreset(editingEvent.reminderEnabled ? editingEvent.reminderPreset : 'none');
      setCustomReminderIso(
        editingEvent.reminderEnabled && editingEvent.reminderPreset === 'custom'
          ? editingEvent.reminderAt
          : null,
      );
      setDescription(editingEvent.description || '');
      setLinks(editingEvent.links || []);
    } else {
      setTitle('');
      setLocation('');
      setDateParts(getTodayPartsInTimezone(tz));
      setTimeParts(null);
      setReminderPreset('none');
      setCustomReminderIso(null);
      setDescription('');
      setLinks([]);
    }
  }, [open, editingEvent, tz]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !datePickerOpen && !timePickerOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, datePickerOpen, timePickerOpen, onClose]);

  const eventDateYmd = `${dateParts.year}-${pad2(dateParts.month)}-${pad2(dateParts.day)}`;
  const eventTimeStr = timeParts ? `${pad2(timeParts.hour24)}:${pad2(timeParts.minute)}` : null;

  const computedReminder = useMemo(
    () =>
      computeEventReminderAt({
        eventDate: eventDateYmd,
        eventTime: eventTimeStr,
        preset: reminderPreset,
        customReminderAt: customReminderIso,
        timezone: tz,
      }),
    [eventDateYmd, eventTimeStr, reminderPreset, customReminderIso, tz],
  );

  const resolvedReminderPreview = useMemo(() => {
    if (!computedReminder.reminderEnabled || !computedReminder.reminderAt) return null;
    const parts = getDateTimePartsInTimezone(computedReminder.reminderAt, tz);
    return `${MONTH_NAMES_SHORT[parts.month - 1]} ${parts.day}, ${parts.year} at ${format12HourTime(parts)}`;
  }, [computedReminder, tz]);

  if (!open) return null;

  const handleAddLink = () => {
    setLinkError(null);
    if (links.length >= 10) {
      setLinkError('You can attach up to 10 links per event.');
      return;
    }
    const check = validateSafeHttpUrl(newLinkUrl);
    if (!check.valid || !check.url) {
      setLinkError(check.error || 'Enter a valid http:// or https:// URL.');
      return;
    }
    if (links.some((l) => l.url === check.url)) {
      setLinkError('This link has already been added.');
      return;
    }
    const label = newLinkLabel.trim().slice(0, 80) || deriveLinkLabel(check.url);
    setLinks((prev) => [...prev, { label, url: check.url! }]);
    setNewLinkLabel('');
    setNewLinkUrl('');
  };

  const handleEnableNotifications = async () => {
    setRequestingNotif(true);
    try {
      await onRequestNotifications();
    } finally {
      setRequestingNotif(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanedTitle = title.trim();
    if (!cleanedTitle) {
      setFormError('Please enter an event title.');
      return;
    }

    // Include any typed link in the inputs if user forgot to tap Add
    let finalLinks = [...links];
    if (newLinkUrl.trim()) {
      const check = validateSafeHttpUrl(newLinkUrl);
      if (!check.valid || !check.url) {
        setLinkError(check.error || 'Enter a valid http:// or https:// URL.');
        return;
      }
      if (!finalLinks.some((l) => l.url === check.url)) {
        finalLinks.push({
          label: newLinkLabel.trim().slice(0, 80) || deriveLinkLabel(check.url),
          url: check.url,
        });
      }
    }

    if (reminderPreset === 'custom' && !customReminderIso) {
      setFormError('Please choose a custom reminder date and time, or select another preset.');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          title: cleanedTitle,
          location: location.trim(),
          eventDate: eventDateYmd,
          eventTime: eventTimeStr,
          reminderEnabled: computedReminder.reminderEnabled,
          reminderPreset: computedReminder.reminderPreset,
          reminderAt: computedReminder.reminderAt,
          description: description.trim(),
          links: finalLinks,
        },
        editingEvent?.id,
      );
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Could not save event.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!editingEvent || !onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete(editingEvent);
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Could not delete event.');
    } finally {
      setDeleting(false);
    }
  };

  const needsNotificationPrompt =
    reminderPreset !== 'none' &&
    notificationPermission !== 'granted' &&
    notificationPermission !== 'unsupported';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4 overscroll-contain"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !datePickerOpen && !timePickerOpen) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingEvent ? 'Edit Event' : 'New Event'}
        className="w-full sm:max-w-[540px] max-h-[92vh] overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-3xl bg-surface border border-edge-strong shadow-2xl pb-safe"
      >
        <div className="sm:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-edge-strong" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-edge">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#8215F5]/14 text-accent-soft flex items-center justify-center">
              <Calendar className="w-4 h-4" />
            </div>
            <h2 className="font-display text-base font-semibold text-ink">
              {editingEvent ? 'Edit Event' : 'New Event'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close event dialog"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-ink-muted hover:text-ink hover:bg-tint transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Title */}
          <div>
            <label htmlFor="event-title-input" className="block text-xs font-medium text-ink-muted mb-1.5">
              Event Title <span className="text-rose-500">*</span>
            </label>
            <input
              id="event-title-input"
              type="text"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Creator Meetup, College Fest, Product Launch"
              className="w-full h-11 px-3.5 rounded-xl bg-canvas border border-edge-strong focus:border-[#8215F5] text-sm text-ink placeholder:text-ink-faint focus:outline-none transition-colors"
            />
          </div>

          {/* Date & Time Pickers (Reusing Kova Material Pickers) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="block text-xs font-medium text-ink-muted mb-1.5">
                Event Date <span className="text-rose-500">*</span>
              </span>
              <button
                type="button"
                onClick={() => setDatePickerOpen(true)}
                className="w-full h-11 px-3.5 rounded-xl bg-canvas hover:bg-elevated/60 border border-edge-strong focus:outline-none focus-visible:border-[#8215F5] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
              >
                <Calendar className="w-4 h-4 text-accent-soft shrink-0" />
                <span className="text-sm font-medium text-ink truncate tabular-nums">
                  {formatShortDateTrigger(dateParts)}
                </span>
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-medium text-ink-muted">Event Time (optional)</span>
                {timeParts && (
                  <button
                    type="button"
                    onClick={() => setTimeParts(null)}
                    className="text-[11px] text-ink-muted hover:text-rose-500 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setTimePickerOpen(true)}
                className="w-full h-11 px-3.5 rounded-xl bg-canvas hover:bg-elevated/60 border border-edge-strong focus:outline-none focus-visible:border-[#8215F5] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
              >
                <Clock className="w-4 h-4 text-accent-soft shrink-0" />
                <span
                  className={`text-sm truncate tabular-nums ${
                    timeParts ? 'font-medium text-ink' : 'text-ink-faint'
                  }`}
                >
                  {timeParts ? format12HourTime(timeParts) : 'All day / Add time'}
                </span>
              </button>
            </div>
          </div>

          {/* Location */}
          <div>
            <label htmlFor="event-location-input" className="block text-xs font-medium text-ink-muted mb-1.5">
              Location (optional)
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="event-location-input"
                type="text"
                maxLength={240}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Venue, city, address, or meeting link"
                className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-canvas border border-edge-strong focus:border-[#8215F5] text-sm text-ink placeholder:text-ink-faint focus:outline-none transition-colors"
              />
            </div>
          </div>

          {/* Reminder */}
          <div className="rounded-2xl bg-surface-sub border border-edge p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft">
                <Bell className="w-3.5 h-3.5 text-accent-soft" />
                Reminder
              </span>
              {resolvedReminderPreview && (
                <span className="text-[11px] font-medium text-accent-soft tabular-nums">
                  {resolvedReminderPreview}
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {EVENT_REMINDER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setReminderPreset(preset.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    reminderPreset === preset.id
                      ? 'bg-[#8215F5] text-white'
                      : 'bg-elevated text-ink-muted hover:text-ink'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {reminderPreset === 'custom' && (
              <DateTimePickerField
                value={customReminderIso}
                timezone={tz}
                onChange={setCustomReminderIso}
                placeholder="Pick custom reminder date & time"
              />
            )}

            {reminderPreset !== 'none' && !timeParts && reminderPreset !== 'custom' && (
              <p className="text-[11px] text-ink-muted">
                No event time is set, so this reminder is calculated from 9:00 AM ({tz}).
              </p>
            )}

            {needsNotificationPrompt && (
              <div className="rounded-xl bg-[#8215F5]/10 border border-[#8215F5]/30 px-3 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2 min-w-0">
                  <BellRing className="w-4 h-4 text-accent-soft shrink-0 mt-0.5" />
                  <p className="text-[11px] text-ink-soft leading-relaxed">
                    {notificationPermission === 'denied'
                      ? 'Browser notifications are blocked in site settings. Kova will still alert you in-app while open.'
                      : 'Allow browser notifications so Kova can alert you when this event reminder fires.'}
                  </p>
                </div>
                {notificationPermission === 'default' && (
                  <button
                    type="button"
                    disabled={requestingNotif}
                    onClick={() => void handleEnableNotifications()}
                    className="h-7 px-2.5 rounded-lg bg-[#8215F5] hover:bg-[#9333FA] text-white text-[11px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {requestingNotif ? 'Enabling…' : 'Allow'}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Links (multiple labeled http/https links) */}
          <div className="rounded-2xl bg-surface-sub border border-edge p-3.5 space-y-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft">
              <Link2 className="w-3.5 h-3.5 text-accent-soft" />
              Links (optional)
            </span>

            {links.length > 0 && (
              <div className="space-y-1.5">
                {links.map((link, idx) => (
                  <div
                    key={`${link.url}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl bg-surface border border-edge px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-ink truncate">{link.label}</p>
                      <p className="text-[11px] text-ink-muted truncate">{link.url}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLinks((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove link ${link.label}`}
                      className="w-7 h-7 rounded-lg text-ink-muted hover:text-rose-500 hover:bg-elevated flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                maxLength={80}
                value={newLinkLabel}
                onChange={(e) => setNewLinkLabel(e.target.value)}
                placeholder="Label (e.g., Tickets)"
                className="sm:col-span-4 h-9 px-3 rounded-xl bg-surface border border-edge-strong focus:border-[#8215F5] text-xs text-ink placeholder:text-ink-faint focus:outline-none"
              />
              <input
                type="url"
                value={newLinkUrl}
                onChange={(e) => {
                  setNewLinkUrl(e.target.value);
                  if (linkError) setLinkError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddLink();
                  }
                }}
                placeholder="https://example.com"
                className="sm:col-span-6 h-9 px-3 rounded-xl bg-surface border border-edge-strong focus:border-[#8215F5] text-xs text-ink placeholder:text-ink-faint focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddLink}
                disabled={!newLinkUrl.trim()}
                className="sm:col-span-2 h-9 px-3 rounded-xl bg-elevated hover:bg-elevated-hover disabled:opacity-40 text-xs font-medium text-ink inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>

            {linkError && (
              <p className="text-[11px] text-rose-500 dark:text-rose-400">{linkError}</p>
            )}
          </div>

          {/* Description */}
          <div>
            <label htmlFor="event-desc-input" className="block text-xs font-medium text-ink-muted mb-1.5">
              Description (optional)
            </label>
            <textarea
              id="event-desc-input"
              rows={3}
              maxLength={4000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Agenda, notes, dress code, or attendees…"
              className="w-full p-3.5 rounded-xl bg-canvas border border-edge-strong focus:border-[#8215F5] text-sm text-ink placeholder:text-ink-faint focus:outline-none resize-none"
            />
          </div>

          {formError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
              {formError}
            </p>
          )}

          {/* Footer */}
          <div className="flex items-center justify-between gap-3 pt-1">
            {editingEvent && onDelete ? (
              confirmDelete ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleConfirmDelete()}
                    className="h-10 px-3.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Confirm delete'}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className="h-10 px-3 rounded-xl bg-elevated text-xs text-ink-muted hover:text-ink cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="h-11 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete</span>
                </button>
              )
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
                  <span>{editingEvent ? 'Save changes' : 'Create Event'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      <MaterialDatePickerDialog
        open={datePickerOpen}
        value={dateParts}
        timezone={tz}
        onCancel={() => setDatePickerOpen(false)}
        onConfirm={(picked) => {
          setDateParts(picked);
          setDatePickerOpen(false);
        }}
      />

      <MaterialTimePickerDialog
        open={timePickerOpen}
        value={timeParts ?? { hour24: 18, minute: 0 }}
        selectedDateLabel={formatMaterialDateHeadline(dateParts)}
        onCancel={() => setTimePickerOpen(false)}
        onConfirm={(picked) => {
          setTimeParts(picked);
          setTimePickerOpen(false);
        }}
      />
    </div>
  );
}
