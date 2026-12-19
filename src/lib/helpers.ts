import type { Category, Item, RecurrenceType } from '../shared/types.ts';

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(
  key: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  let fmt = formatterCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options);
    if (formatterCache.size > 64) {
      formatterCache.clear();
    }
    formatterCache.set(key, fmt);
  }
  return fmt;
}

export function formatCreatedAt(iso: string, timezone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value || '';
    return `${get('day')}-${get('month')}-${get('year')} ${get('hour')}:${get('minute')}`;
  } catch {
    return date.toLocaleString('en-GB');
  }
}

export function getGreeting(timezone: string): string {
  try {
    const hourStr = getFormatter(`hour:${timezone}`, 'en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hour12: false,
    }).format(new Date());
    const hour = Number.parseInt(hourStr, 10);
    if (hour < 5) return 'Good night';
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  } catch {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }
}

export function formatCurrentDate(timezone: string): string {
  try {
    return getFormatter(`fullDate:${timezone}`, 'en-US', {
      timeZone: timezone,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    }).format(new Date());
  } catch {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
  }
}

function getYmdInTimezone(date: Date, timezone: string): string {
  try {
    return getFormatter(`ymd:${timezone}`, 'en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function isDateToday(iso: string | null, timezone: string): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return getYmdInTimezone(d, timezone) === getYmdInTimezone(new Date(), timezone);
}

export function isItemOverdue(item: Item, timezone: string): boolean {
  if (item.status === 'completed') return false;
  const deadlineIso = item.itemType === 'task' ? item.dueByAt : item.dueAt;
  if (!deadlineIso) return false;
  const due = new Date(deadlineIso);
  if (Number.isNaN(due.getTime())) return false;
  const now = new Date();
  // A task's selected time is its reminder/notification time, not its
  // expiry time. Keep it in Today for the entire local calendar day and
  // mark it overdue only after that day has ended.
  return getYmdInTimezone(due, timezone) < getYmdInTimezone(now, timezone);
}

export function isItemUpcoming(item: Item, timezone: string): boolean {
  if (item.status === 'completed' || !item.dueAt) return false;
  const due = new Date(item.dueAt);
  if (Number.isNaN(due.getTime())) return false;
  return getYmdInTimezone(due, timezone) > getYmdInTimezone(new Date(), timezone);
}

export function formatFriendlyDue(
  iso: string | null,
  hasExplicitTime: boolean,
  timezone: string,
): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  let timeStr = '';
  if (hasExplicitTime) {
    try {
      timeStr = getFormatter(`time:${timezone}`, 'en-US', {
        timeZone: timezone,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(date);
    } catch {
      timeStr = date.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    }
  }

  const now = new Date();
  const dueYmd = getYmdInTimezone(date, timezone);
  if (dueYmd === getYmdInTimezone(now, timezone)) {
    return timeStr ? `Today · ${timeStr}` : 'Today';
  }
  if (dueYmd === getYmdInTimezone(new Date(now.getTime() + 86_400_000), timezone)) {
    return timeStr ? `Tomorrow · ${timeStr}` : 'Tomorrow';
  }

  let dayStr = '';
  try {
    dayStr = getFormatter(`day:${timezone}`, 'en-US', {
      timeZone: timezone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    dayStr = date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  }

  return timeStr ? `${dayStr} · ${timeStr}` : dayStr;
}

export function formatRecurrenceLabel(
  recurrence?: RecurrenceType,
  intervalDays?: number | null,
): string {
  if (!recurrence || recurrence === 'none') return '';
  if (recurrence === 'daily') return 'Repeats daily';
  if (recurrence === 'weekly') return 'Repeats weekly';
  if (recurrence === 'monthly') return 'Repeats monthly';
  if (recurrence === 'custom') {
    const n = intervalDays || 2;
    return `Every ${n} day${n === 1 ? '' : 's'}`;
  }
  return '';
}

const CATEGORY_KEYWORDS: Array<{ match: string[]; keywords: string[] }> = [
  {
    match: ['youtube'],
    keywords: [
      'youtube',
      'video',
      'script',
      'thumbnail',
      'upload',
      'shorts',
      'vlog',
      'channel',
      'edit',
      'shoot',
      'b-roll',
      'sponsor',
      'unboxing',
      'comparison video',
      'review video',
    ],
  },
  {
    match: ['iqoo', 'iqoo community'],
    keywords: [
      'iqoo',
      'community',
      'moderator',
      'fan meet',
      'meetup',
      'iqoo team',
      'ranger',
      'forum',
      'thread',
      'giveaway',
      'contest',
    ],
  },
  {
    match: ['grovity'],
    keywords: [
      'grovity',
      'website',
      'client',
      'marketing',
      'campaign',
      'agency',
      'brand',
      'seo',
      'ads',
      'landing page',
      'invoice',
      'proposal',
      'pitch',
      'lead',
    ],
  },
  {
    match: ['personal'],
    keywords: [
      'electricity',
      'bill',
      'rent',
      'gym',
      'workout',
      'doctor',
      'dentist',
      'medicine',
      'groceries',
      'family',
      'mom',
      'dad',
      'home',
      'bank',
      'personal',
      'appointment',
      'haircut',
      'pay ',
    ],
  },
];

export function suggestCategoryId(text: string, categories: Category[]): string | null {
  const lower = text.trim().toLowerCase();
  if (!lower || lower.length < 3) return null;

  // Direct category name match first (supports custom categories too!)
  for (const cat of categories) {
    if (cat.isSystemInbox) continue;
    if (lower.includes(cat.name.toLowerCase())) {
      return cat.id;
    }
  }

  // Domain keyword match
  for (const rule of CATEGORY_KEYWORDS) {
    if (rule.keywords.some((kw) => lower.includes(kw))) {
      const cat = categories.find((c) =>
        rule.match.some((m) => c.name.toLowerCase().includes(m)),
      );
      if (cat) return cat.id;
    }
  }

  return null;
}

export const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

export const CATEGORY_COLOR_SWATCHES = [
  '#8215F5',
  '#EF4444',
  '#F59E0B',
  '#10B981',
  '#3B82F6',
  '#EC4899',
  '#6366F1',
  '#14B8A6',
  '#A1A1B5',
];
