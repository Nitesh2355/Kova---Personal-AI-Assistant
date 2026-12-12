import {
  ArrowUpDown,
  Bell,
  Calendar,
  Clock,
  ExternalLink,
  Link2,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { MONTH_NAMES_SHORT } from '../lib/dateTimeParts.ts';
import {
  classifyEventBucket,
  formatEventDateDisplay,
  formatEventTimeDisplay,
  formatReminderPresetLabel,
  parseEventDateParts,
} from '../lib/eventsRepository.ts';
import type { KovaEvent } from '../shared/types.ts';
import { buildMapsNavigationUrl } from '../shared/urlValidation.ts';

type EventFilterTab = 'upcoming' | 'today' | 'past' | 'all';

interface EventsViewProps {
  events: KovaEvent[];
  tableReady: boolean;
  timezone: string;
  onAddEvent: () => void;
  onEditEvent: (event: KovaEvent) => void;
  onDeleteEvent: (event: KovaEvent) => Promise<void>;
  onRetryLoad?: () => Promise<void>;
}

export function EventsView({
  events,
  tableReady,
  timezone,
  onAddEvent,
  onEditEvent,
  onDeleteEvent,
  onRetryLoad,
}: EventsViewProps) {
  const tz = timezone || 'Asia/Kolkata';

  const [filterTab, setFilterTab] = useState<EventFilterTab>('upcoming');
  const [search, setSearch] = useState('');
  const [sortAsc, setSortAsc] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<KovaEvent | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);

  const counts = useMemo(() => {
    let today = 0;
    let upcoming = 0;
    let past = 0;
    for (const ev of events) {
      const bucket = classifyEventBucket(ev, tz);
      if (bucket === 'today') {
        today += 1;
        upcoming += 1; // Today's events also appear in Upcoming for practical visibility
      } else if (bucket === 'upcoming') {
        upcoming += 1;
      } else {
        past += 1;
      }
    }
    return { today, upcoming, past, all: events.length };
  }, [events, tz]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = events.filter((ev) => {
      const bucket = classifyEventBucket(ev, tz);
      if (filterTab === 'today' && bucket !== 'today') return false;
      if (filterTab === 'upcoming' && bucket === 'past') return false;
      if (filterTab === 'past' && bucket !== 'past') return false;

      if (q) {
        const haystack = [
          ev.title,
          ev.location,
          ev.description,
          ...ev.links.map((l) => `${l.label} ${l.url}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const dir = filterTab === 'past' ? (sortAsc ? -1 : 1) : sortAsc ? 1 : -1;
    return [...list].sort((a, b) => {
      const keyA = `${a.eventDate}T${a.eventTime || '23:59'}`;
      const keyB = `${b.eventDate}T${b.eventTime || '23:59'}`;
      return keyA.localeCompare(keyB) * dir;
    });
  }, [events, filterTab, search, sortAsc, tz]);

  const handleDelete = async (ev: KovaEvent) => {
    if (deletingId) return;
    setDeletingId(ev.id);
    try {
      await onDeleteEvent(ev);
      if (selectedEvent?.id === ev.id) setSelectedEvent(null);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleRetry = async () => {
    if (!onRetryLoad || retrying) return;
    setRetrying(true);
    try {
      await onRetryLoad();
    } finally {
      setRetrying(false);
    }
  };

  const FILTER_TABS: Array<{ id: EventFilterTab; label: string; count: number }> = [
    { id: 'upcoming', label: 'Upcoming', count: counts.upcoming },
    { id: 'today', label: 'Today', count: counts.today },
    { id: 'past', label: 'Past', count: counts.past },
    { id: 'all', label: 'All', count: counts.all },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Events
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-ink-muted tabular-nums">
            <strong className="text-ink font-semibold">{counts.upcoming}</strong> upcoming
            <span aria-hidden="true" className="mx-2 text-edge-strong">
              ·
            </span>
            <strong className="text-accent-soft font-semibold">{counts.today}</strong> today
            <span aria-hidden="true" className="mx-2 text-edge-strong">
              ·
            </span>
            <strong className="text-ink-soft font-semibold">{counts.past}</strong> past
          </p>
        </div>

        <button
          type="button"
          onClick={onAddEvent}
          className="h-11 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-[0_6px_18px_rgba(130,21,245,0.28)] transition-all cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" strokeWidth={2.5} />
          <span>Add Event</span>
        </button>
      </div>

      {/* Schema migration notice if events table not yet created in Supabase */}
      {!tableReady && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">Events table setup required</p>
            <p className="text-xs text-ink-muted leading-relaxed">
              Run the SQL migration in{' '}
              <code className="px-1 py-0.5 rounded bg-surface border border-edge text-[11px]">
                supabase/migrations/20261212_events_and_ai_actions.sql
              </code>{' '}
              in your Supabase SQL Editor to enable persistent Events.
            </p>
          </div>
          {onRetryLoad && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetry()}
              className="h-9 px-3.5 rounded-xl bg-surface hover:bg-elevated border border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
              <span>Recheck</span>
            </button>
          )}
        </div>
      )}

      {/* Filter Tabs + Search + Sort */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-xl bg-surface border border-edge self-start">
          {FILTER_TABS.map((tab) => {
            const active = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active ? 'bg-[#8215F5] text-white' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[11px] tabular-nums ${
                    active ? 'text-white/85' : 'text-ink-faint'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 flex-1 md:max-w-sm">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search events, locations…"
              className="w-full h-10 pl-9 pr-8 rounded-xl bg-surface border border-edge-strong focus:border-[#8215F5] text-xs sm:text-sm text-ink placeholder:text-ink-faint focus:outline-none transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="w-6 h-6 rounded-md text-ink-muted hover:text-ink flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSortAsc((v) => !v)}
            title={sortAsc ? 'Sorted earliest first' : 'Sorted latest first'}
            aria-label="Toggle date sort order"
            className="h-10 px-3 rounded-xl bg-surface hover:bg-elevated border border-edge-strong text-xs font-medium text-ink-soft hover:text-ink inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-accent-soft" />
            <span className="hidden sm:inline">{sortAsc ? 'Soonest' : 'Latest'}</span>
          </button>
        </div>
      </div>

      {/* Event List / Empty State */}
      {filteredEvents.length === 0 ? (
        <div className="rounded-3xl bg-surface border border-edge px-6 py-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#8215F5]/12 text-accent-soft flex items-center justify-center mx-auto">
            <Calendar className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">
              {search
                ? 'No matching events'
                : filterTab === 'today'
                  ? 'No events scheduled for today'
                  : filterTab === 'past'
                    ? 'No past events yet'
                    : 'No upcoming events yet'}
            </p>
            <p className="text-xs text-ink-muted max-w-sm mx-auto leading-relaxed">
              {search
                ? 'Try a different keyword or switch filters.'
                : 'Add meetups, trips, launches, or deadlines with reminders, locations, and links — or ask Kova AI to schedule one.'}
            </p>
          </div>
          {!search && (
            <button
              type="button"
              onClick={onAddEvent}
              className="mt-2 h-10 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Event</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredEvents.map((ev) => {
            const dParts = parseEventDateParts(ev.eventDate);
            const monthLabel = dParts ? MONTH_NAMES_SHORT[dParts.month - 1] : '';
            const dayNum = dParts ? dParts.day : '';
            const timeLabel = formatEventTimeDisplay(ev.eventTime);
            const reminderLabel = formatReminderPresetLabel(ev, tz);
            const mapsUrl = buildMapsNavigationUrl(ev.location);
            const bucket = classifyEventBucket(ev, tz);
            const isPast = bucket === 'past';
            const isToday = bucket === 'today';
            const isConfirmingDelete = confirmDeleteId === ev.id;

            return (
              <article
                key={ev.id}
                className={`group rounded-2xl bg-surface border transition-colors p-4 flex flex-col gap-3 ${
                  isToday
                    ? 'border-[#8215F5]/45'
                    : 'border-edge hover:border-edge-strong'
                } ${isPast ? 'opacity-80' : ''}`}
              >
                <div className="flex items-start gap-3.5">
                  {/* Date block */}
                  <button
                    type="button"
                    onClick={() => setSelectedEvent(ev)}
                    className={`w-13 shrink-0 rounded-xl border py-2 text-center cursor-pointer transition-colors ${
                      isToday
                        ? 'bg-[#8215F5]/14 border-[#8215F5]/40 text-accent-soft'
                        : 'bg-canvas border-edge text-ink'
                    }`}
                  >
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      {monthLabel}
                    </span>
                    <span className="block font-display text-lg font-bold leading-tight tabular-nums">
                      {dayNum}
                    </span>
                  </button>

                  {/* Main Details */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedEvent(ev)}
                      className="text-left w-full cursor-pointer"
                    >
                      <h3 className="text-sm sm:text-[15px] font-semibold text-ink group-hover:text-accent-soft transition-colors line-clamp-2">
                        {ev.title}
                      </h3>
                    </button>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5 text-accent-soft shrink-0" />
                        <span>
                          {formatEventDateDisplay(ev.eventDate, tz)}
                          {timeLabel ? ` · ${timeLabel}` : ' · All day'}
                        </span>
                      </span>
                    </div>

                    {ev.location && (
                      <div className="flex items-center gap-1.5 text-xs text-ink-soft">
                        <MapPin className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                        <span className="truncate">{ev.location}</span>
                      </div>
                    )}

                    {/* Metadata line: Reminder + Links count */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-ink-muted">
                      {reminderLabel && (
                        <span className="inline-flex items-center gap-1 text-accent-soft">
                          <Bell className="w-3 h-3 shrink-0" />
                          <span>
                            {reminderLabel}
                            {ev.reminderDeliveredAt ? ' · Sent' : ''}
                          </span>
                        </span>
                      )}
                      {ev.links.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Link2 className="w-3 h-3 shrink-0" />
                          <span>
                            {ev.links.length} {ev.links.length === 1 ? 'link' : 'links'}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quick Links strip */}
                {ev.links.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-edge/70">
                    {ev.links.slice(0, 3).map((link, i) => (
                      <a
                        key={`${link.url}-${i}`}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-edge text-[11px] font-medium text-accent-soft transition-colors max-w-[180px]"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{link.label}</span>
                      </a>
                    ))}
                    {ev.links.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setSelectedEvent(ev)}
                        className="h-7 px-2 rounded-lg text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                      >
                        +{ev.links.length - 3} more
                      </button>
                    )}
                  </div>
                )}

                {/* Card Action Bar */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-edge/70">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedEvent(ev)}
                      className="h-8 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-edge text-[11px] font-medium text-ink-soft hover:text-ink transition-colors cursor-pointer"
                    >
                      Details
                    </button>
                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-8 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-edge text-[11px] font-medium text-ink-soft hover:text-accent-soft inline-flex items-center gap-1 transition-colors"
                      >
                        <Navigation className="w-3 h-3" />
                        <span>Directions</span>
                      </a>
                    )}
                  </div>

                  {isConfirmingDelete ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={deletingId === ev.id}
                        onClick={() => void handleDelete(ev)}
                        className="h-7 px-2.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-[11px] font-medium cursor-pointer disabled:opacity-50"
                      >
                        {deletingId === ev.id ? 'Deleting…' : 'Delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-7 px-2 rounded-lg text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onEditEvent(ev)}
                        aria-label={`Edit ${ev.title}`}
                        title="Edit event"
                        className="w-8 h-8 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(ev.id)}
                        aria-label={`Delete ${ev.title}`}
                        title="Delete event"
                        className="w-8 h-8 rounded-lg text-ink-muted hover:text-rose-500 hover:bg-elevated flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Event Detail Modal */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedEvent(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedEvent.title}
            className="w-full sm:max-w-[480px] max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-surface border border-edge-strong shadow-2xl p-5 space-y-4 pb-safe"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-soft">
                  Event Details
                </p>
                <h2 className="mt-0.5 font-display text-lg font-semibold text-ink break-words">
                  {selectedEvent.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                aria-label="Close event details"
                className="w-8 h-8 rounded-xl text-ink-muted hover:text-ink hover:bg-elevated flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex items-center gap-2.5 text-ink">
                <Calendar className="w-4 h-4 text-accent-soft shrink-0" />
                <span className="tabular-nums">
                  {formatEventDateDisplay(selectedEvent.eventDate, tz)}
                  {formatEventTimeDisplay(selectedEvent.eventTime)
                    ? ` · ${formatEventTimeDisplay(selectedEvent.eventTime)}`
                    : ' · All day'}
                </span>
              </div>

              {selectedEvent.location && (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 text-ink-soft min-w-0">
                    <MapPin className="w-4 h-4 text-accent-soft shrink-0" />
                    <span className="break-words">{selectedEvent.location}</span>
                  </div>
                  {buildMapsNavigationUrl(selectedEvent.location) && (
                    <a
                      href={buildMapsNavigationUrl(selectedEvent.location)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-lg bg-[#8215F5]/12 text-accent-soft text-xs font-medium inline-flex items-center gap-1 shrink-0"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>Map</span>
                    </a>
                  )}
                </div>
              )}

              {formatReminderPresetLabel(selectedEvent, tz) && (
                <div className="flex items-center gap-2.5 text-ink-soft">
                  <Bell className="w-4 h-4 text-accent-soft shrink-0" />
                  <span>
                    Reminder: {formatReminderPresetLabel(selectedEvent, tz)}
                    {selectedEvent.reminderDeliveredAt ? ' (Sent)' : ''}
                  </span>
                </div>
              )}
            </div>

            {selectedEvent.description && (
              <div className="rounded-2xl bg-canvas border border-edge p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint mb-1">
                  Description
                </p>
                <p className="text-xs sm:text-sm text-ink-soft whitespace-pre-wrap leading-relaxed break-words">
                  {selectedEvent.description}
                </p>
              </div>
            )}

            {selectedEvent.links.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
                  Links
                </p>
                <div className="space-y-1.5">
                  {selectedEvent.links.map((link, i) => (
                    <a
                      key={`${link.url}-${i}`}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 rounded-xl bg-canvas hover:bg-elevated border border-edge px-3 py-2 text-xs transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-ink truncate">{link.label}</p>
                        <p className="text-[11px] text-ink-muted truncate">{link.url}</p>
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 text-accent-soft shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-edge">
              <button
                type="button"
                onClick={() => {
                  const target = selectedEvent;
                  setSelectedEvent(null);
                  onEditEvent(target);
                }}
                className="h-10 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit Event</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
