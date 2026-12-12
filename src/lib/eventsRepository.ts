import type { EventLink, EventReminderPreset, KovaEvent } from '../shared/types.ts';
import { sanitizeEventLinks } from '../shared/urlValidation.ts';
import {
  format12HourTime,
  getDateTimePartsInTimezone,
  getTodayPartsInTimezone,
  MONTH_NAMES_SHORT,
  pad2,
  WEEKDAY_NAMES_SHORT,
  zonedPartsToIso,
  type ZonedDateParts,
  type ZonedTimeParts,
} from './dateTimeParts.ts';
import { supabase } from './supabase.ts';

interface EventRow {
  id: string;
  user_id: string;
  title: string;
  location: string;
  event_date: string;
  event_time: string | null;
  reminder_at: string | null;
  reminder_enabled: boolean;
  reminder_preset: EventReminderPreset;
  reminder_delivered_at: string | null;
  description: string;
  links: unknown;
  created_at: string;
  updated_at: string;
}

export const EVENT_REMINDER_PRESETS: Array<{
  id: EventReminderPreset;
  label: string;
  offsetMinutes: number | null;
}> = [
  { id: 'none', label: 'No reminder', offsetMinutes: null },
  { id: 'at_time', label: 'At event time', offsetMinutes: 0 },
  { id: '5m', label: '5 minutes before', offsetMinutes: 5 },
  { id: '15m', label: '15 minutes before', offsetMinutes: 15 },
  { id: '30m', label: '30 minutes before', offsetMinutes: 30 },
  { id: '1h', label: '1 hour before', offsetMinutes: 60 },
  { id: '1d', label: '1 day before', offsetMinutes: 24 * 60 },
  { id: 'custom', label: 'Custom date & time', offsetMinutes: null },
];

export function isEventsMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(error.message?.includes('Could not find the table')) ||
    Boolean(error.message?.includes('does not exist'))
  );
}

export function normalizeEventTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!m) return null;
  const hh = Number.parseInt(m[1], 10);
  const mm = Number.parseInt(m[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function parseEventDateParts(eventDate: string): ZonedDateParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(eventDate.trim());
  if (!m) return null;
  return {
    year: Number.parseInt(m[1], 10),
    month: Number.parseInt(m[2], 10),
    day: Number.parseInt(m[3], 10),
  };
}

export function parseEventTimeParts(eventTime: string | null | undefined): ZonedTimeParts | null {
  const norm = normalizeEventTime(eventTime);
  if (!norm) return null;
  const [h, m] = norm.split(':').map((n) => Number.parseInt(n, 10));
  return { hour24: h, minute: m };
}

/**
 * Computes the UTC ISO timestamp for the event's start in the user's timezone.
 * When eventTime is omitted, defaults to 09:00 local time for reminder offset calculations.
 */
export function computeEventStartIso(
  eventDate: string,
  eventTime: string | null,
  timezone: string,
): string | null {
  const dateParts = parseEventDateParts(eventDate);
  if (!dateParts) return null;
  const timeParts = parseEventTimeParts(eventTime) ?? { hour24: 9, minute: 0 };
  return zonedPartsToIso(
    {
      year: dateParts.year,
      month: dateParts.month,
      day: dateParts.day,
      hour24: timeParts.hour24,
      minute: timeParts.minute,
    },
    timezone || 'Asia/Kolkata',
  );
}

/**
 * Calculates the exact UTC ISO reminder timestamp given an event date/time, preset, and user timezone.
 */
export function computeEventReminderAt(params: {
  eventDate: string;
  eventTime: string | null;
  preset: EventReminderPreset;
  customReminderAt?: string | null;
  timezone: string;
}): { reminderEnabled: boolean; reminderAt: string | null; reminderPreset: EventReminderPreset } {
  const { eventDate, eventTime, preset, customReminderAt, timezone } = params;
  if (preset === 'none') {
    return { reminderEnabled: false, reminderAt: null, reminderPreset: 'none' };
  }

  if (preset === 'custom') {
    if (!customReminderAt) {
      return { reminderEnabled: false, reminderAt: null, reminderPreset: 'none' };
    }
    const parsed = new Date(customReminderAt);
    if (Number.isNaN(parsed.getTime())) {
      return { reminderEnabled: false, reminderAt: null, reminderPreset: 'none' };
    }
    return {
      reminderEnabled: true,
      reminderAt: parsed.toISOString(),
      reminderPreset: 'custom',
    };
  }

  const startIso = computeEventStartIso(eventDate, eventTime, timezone);
  if (!startIso) {
    return { reminderEnabled: false, reminderAt: null, reminderPreset: 'none' };
  }

  const presetMeta = EVENT_REMINDER_PRESETS.find((p) => p.id === preset);
  const offsetMin = presetMeta?.offsetMinutes ?? 0;
  const triggerMs = new Date(startIso).getTime() - offsetMin * 60_000;

  return {
    reminderEnabled: true,
    reminderAt: new Date(triggerMs).toISOString(),
    reminderPreset: preset,
  };
}

export function classifyEventBucket(
  event: Pick<KovaEvent, 'eventDate' | 'eventTime'>,
  timezone: string,
  now = new Date(),
): 'today' | 'upcoming' | 'past' {
  const tz = timezone || 'Asia/Kolkata';
  const today = getTodayPartsInTimezone(tz);
  const todayYmd = `${today.year}-${pad2(today.month)}-${pad2(today.day)}`;

  if (event.eventDate > todayYmd) return 'upcoming';
  if (event.eventDate < todayYmd) return 'past';

  // Same calendar day: if an explicit time is set and already passed by > 1 minute, it's still
  // considered Today (so "Today's events" always shows all of today's schedule cleanly).
  return 'today';
}

export function isEventInPastNow(
  event: Pick<KovaEvent, 'eventDate' | 'eventTime'>,
  timezone: string,
  now = new Date(),
): boolean {
  const tz = timezone || 'Asia/Kolkata';
  const nowParts = getDateTimePartsInTimezone(now, tz);
  const todayYmd = `${nowParts.year}-${pad2(nowParts.month)}-${pad2(nowParts.day)}`;
  if (event.eventDate < todayYmd) return true;
  if (event.eventDate > todayYmd) return false;
  const timeParts = parseEventTimeParts(event.eventTime);
  if (!timeParts) return false;
  return (
    timeParts.hour24 < nowParts.hour24 ||
    (timeParts.hour24 === nowParts.hour24 && timeParts.minute < nowParts.minute)
  );
}

export function formatEventDateDisplay(eventDate: string, timezone: string): string {
  const parts = parseEventDateParts(eventDate);
  if (!parts) return eventDate;
  const today = getTodayPartsInTimezone(timezone || 'Asia/Kolkata');
  const todayYmd = `${today.year}-${pad2(today.month)}-${pad2(today.day)}`;
  const tmrUtc = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  const tomorrowYmd = `${tmrUtc.getUTCFullYear()}-${pad2(tmrUtc.getUTCMonth() + 1)}-${pad2(tmrUtc.getUTCDate())}`;

  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekday = WEEKDAY_NAMES_SHORT[utc.getUTCDay()];
  const month = MONTH_NAMES_SHORT[parts.month - 1];
  const suffix = parts.year !== today.year ? `, ${parts.year}` : '';

  if (eventDate === todayYmd) return `Today · ${month} ${parts.day}`;
  if (eventDate === tomorrowYmd) return `Tomorrow · ${month} ${parts.day}`;
  return `${weekday}, ${month} ${parts.day}${suffix}`;
}

export function formatEventTimeDisplay(eventTime: string | null): string | null {
  const parts = parseEventTimeParts(eventTime);
  if (!parts) return null;
  return format12HourTime(parts);
}

export function formatReminderPresetLabel(
  event: Pick<KovaEvent, 'reminderEnabled' | 'reminderPreset' | 'reminderAt'>,
  timezone: string,
): string | null {
  if (!event.reminderEnabled || !event.reminderAt) return null;
  const preset = EVENT_REMINDER_PRESETS.find((p) => p.id === event.reminderPreset);
  if (preset && preset.id !== 'custom' && preset.id !== 'none') {
    return preset.label;
  }
  const d = new Date(event.reminderAt);
  if (Number.isNaN(d.getTime())) return 'Reminder set';
  const parts = getDateTimePartsInTimezone(d, timezone || 'Asia/Kolkata');
  const month = MONTH_NAMES_SHORT[parts.month - 1];
  return `${month} ${parts.day}, ${format12HourTime(parts)}`;
}

function mapEventRow(row: EventRow): KovaEvent {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    location: row.location || '',
    eventDate: row.event_date,
    eventTime: normalizeEventTime(row.event_time),
    reminderAt: row.reminder_at,
    reminderEnabled: Boolean(row.reminder_enabled),
    reminderPreset: row.reminder_preset || 'none',
    reminderDeliveredAt: row.reminder_delivered_at,
    description: row.description || '',
    links: sanitizeEventLinks(row.links),
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  };
}

export interface SaveEventInput {
  title: string;
  location?: string;
  eventDate: string;
  eventTime?: string | null;
  reminderEnabled: boolean;
  reminderPreset: EventReminderPreset;
  reminderAt: string | null;
  description?: string;
  links?: EventLink[];
}

export const eventsRepo = {
  async listEvents(userId: string): Promise<{ events: KovaEvent[]; tableReady: boolean }> {
    const { data, error } = await supabase
      .from('events')
      .select(
        'id, user_id, title, location, event_date, event_time, reminder_at, reminder_enabled, reminder_preset, reminder_delivered_at, description, links, created_at, updated_at',
      )
      .eq('user_id', userId)
      .order('event_date', { ascending: true })
      .order('event_time', { ascending: true, nullsFirst: false });

    if (error) {
      if (isEventsMissingTableError(error)) {
        return { events: [], tableReady: false };
      }
      throw new Error(error.message || 'Could not load events.');
    }

    return {
      events: ((data as EventRow[]) || []).map(mapEventRow),
      tableReady: true,
    };
  },

  async createEvent(userId: string, input: SaveEventInput): Promise<KovaEvent> {
    const cleanTitle = input.title.trim().slice(0, 200);
    if (!cleanTitle) {
      throw new Error('Event title is required.');
    }
    if (!parseEventDateParts(input.eventDate)) {
      throw new Error('Please choose a valid event date.');
    }

    const cleanLinks = sanitizeEventLinks(input.links || []);
    const cleanTime = normalizeEventTime(input.eventTime);

    const { data, error } = await supabase
      .from('events')
      .insert({
        user_id: userId,
        title: cleanTitle,
        location: (input.location || '').trim().slice(0, 240),
        event_date: input.eventDate,
        event_time: cleanTime,
        reminder_enabled: Boolean(input.reminderEnabled && input.reminderAt),
        reminder_preset: input.reminderEnabled && input.reminderAt ? input.reminderPreset : 'none',
        reminder_at: input.reminderEnabled && input.reminderAt ? input.reminderAt : null,
        reminder_delivered_at: null,
        description: (input.description || '').trim().slice(0, 4000),
        links: cleanLinks,
      })
      .select(
        'id, user_id, title, location, event_date, event_time, reminder_at, reminder_enabled, reminder_preset, reminder_delivered_at, description, links, created_at, updated_at',
      )
      .single();

    if (error) {
      if (isEventsMissingTableError(error)) {
        throw new Error(
          'The Events table is not set up in Supabase yet. Run the latest SQL migration in Supabase SQL Editor.',
        );
      }
      throw new Error(error.message || 'Could not save event.');
    }

    return mapEventRow(data as EventRow);
  },

  async updateEvent(userId: string, eventId: string, input: SaveEventInput): Promise<KovaEvent> {
    const cleanTitle = input.title.trim().slice(0, 200);
    if (!cleanTitle) {
      throw new Error('Event title is required.');
    }
    if (!parseEventDateParts(input.eventDate)) {
      throw new Error('Please choose a valid event date.');
    }

    const cleanLinks = sanitizeEventLinks(input.links || []);
    const cleanTime = normalizeEventTime(input.eventTime);

    const { data, error } = await supabase
      .from('events')
      .update({
        title: cleanTitle,
        location: (input.location || '').trim().slice(0, 240),
        event_date: input.eventDate,
        event_time: cleanTime,
        reminder_enabled: Boolean(input.reminderEnabled && input.reminderAt),
        reminder_preset: input.reminderEnabled && input.reminderAt ? input.reminderPreset : 'none',
        reminder_at: input.reminderEnabled && input.reminderAt ? input.reminderAt : null,
        reminder_delivered_at: null,
        description: (input.description || '').trim().slice(0, 4000),
        links: cleanLinks,
      })
      .eq('id', eventId)
      .eq('user_id', userId)
      .select(
        'id, user_id, title, location, event_date, event_time, reminder_at, reminder_enabled, reminder_preset, reminder_delivered_at, description, links, created_at, updated_at',
      )
      .single();

    if (error) {
      throw new Error(error.message || 'Could not update event.');
    }

    return mapEventRow(data as EventRow);
  },

  async deleteEvent(userId: string, eventId: string): Promise<void> {
    const { error } = await supabase
      .from('events')
      .delete()
      .eq('id', eventId)
      .eq('user_id', userId);

    if (error) {
      throw new Error(error.message || 'Could not delete event.');
    }
  },

  async markReminderDelivered(userId: string, eventId: string): Promise<void> {
    const { error } = await supabase
      .from('events')
      .update({ reminder_delivered_at: new Date().toISOString() })
      .eq('id', eventId)
      .eq('user_id', userId);

    if (error) {
      // Non-fatal background notification marker
      console.warn('[Kova Events] Could not mark reminder delivered:', error.message);
    }
  },
};
