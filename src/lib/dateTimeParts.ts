export interface ZonedDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export interface ZonedTimeParts {
  hour24: number; // 0-23
  minute: number; // 0-59
}

export interface ZonedDateTimeParts extends ZonedDateParts, ZonedTimeParts {}

export interface CalendarCell {
  year: number;
  month: number; // 1-12
  day: number;
  inCurrentMonth: boolean;
}

export const WEEKDAY_SHORT_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
export const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const MONTH_NAMES_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
export const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2150) return false;
  if (month < 1 || month > 12) return false;
  const maxDay = daysInMonth(year, month);
  return day >= 1 && day <= maxDay;
}

/**
 * Extracts wall-clock date & time components of an instant in the specified IANA timezone.
 */
export function getDateTimePartsInTimezone(
  source: Date | string,
  timeZone: string,
): ZonedDateTimeParts {
  const date = typeof source === 'string' ? new Date(source) : source;
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(safeDate);
    const get = (type: string) =>
      Number.parseInt(parts.find((p) => p.type === type)?.value || '0', 10);

    const rawHour = get('hour');
    return {
      year: get('year'),
      month: get('month'),
      day: get('day'),
      hour24: rawHour === 24 ? 0 : rawHour,
      minute: get('minute'),
    };
  } catch {
    return {
      year: safeDate.getFullYear(),
      month: safeDate.getMonth() + 1,
      day: safeDate.getDate(),
      hour24: safeDate.getHours(),
      minute: safeDate.getMinutes(),
    };
  }
}

export function getTodayPartsInTimezone(timeZone: string): ZonedDateParts {
  const p = getDateTimePartsInTimezone(new Date(), timeZone);
  return { year: p.year, month: p.month, day: p.day };
}

/**
 * Converts wall-clock parts in `timeZone` (e.g. Asia/Kolkata) into an exact UTC ISO string.
 * Uses two-step Intl convergence so both fixed offsets (+05:30) and DST zones resolve accurately.
 */
export function zonedPartsToIso(parts: ZonedDateTimeParts, timeZone: string): string {
  const targetUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour24,
    parts.minute,
    0,
    0,
  );

  try {
    let guessMs = targetUtcMs;
    for (let i = 0; i < 3; i++) {
      const rendered = getDateTimePartsInTimezone(new Date(guessMs), timeZone);
      const renderedAsUtcMs = Date.UTC(
        rendered.year,
        rendered.month - 1,
        rendered.day,
        rendered.hour24,
        rendered.minute,
        0,
        0,
      );
      const diffMs = targetUtcMs - renderedAsUtcMs;
      if (diffMs === 0) break;
      guessMs += diffMs;
    }
    return new Date(guessMs).toISOString();
  } catch {
    return new Date(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour24,
      parts.minute,
      0,
      0,
    ).toISOString();
  }
}

export function to12Hour(hour24: number): { hour12: number; period: 'AM' | 'PM' } {
  const normalized = ((hour24 % 24) + 24) % 24;
  const period: 'AM' | 'PM' = normalized >= 12 ? 'PM' : 'AM';
  const mod = normalized % 12;
  return { hour12: mod === 0 ? 12 : mod, period };
}

export function to24Hour(hour12: number, period: 'AM' | 'PM'): number {
  const clamped = Math.max(1, Math.min(12, Math.floor(hour12)));
  if (period === 'AM') {
    return clamped === 12 ? 0 : clamped;
  }
  return clamped === 12 ? 12 : clamped + 12;
}

export function formatMaterialDateHeadline(parts: ZonedDateParts): string {
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekday = WEEKDAY_NAMES_SHORT[utcDate.getUTCDay()];
  const monthShort = MONTH_NAMES_SHORT[parts.month - 1];
  return `${weekday}, ${monthShort} ${parts.day}`;
}

export function formatShortDateTrigger(parts: ZonedDateParts): string {
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekday = WEEKDAY_NAMES_SHORT[utcDate.getUTCDay()];
  const monthShort = MONTH_NAMES_SHORT[parts.month - 1];
  return `${weekday}, ${monthShort} ${parts.day}, ${parts.year}`;
}

export function format12HourTime(parts: ZonedTimeParts): string {
  const { hour12, period } = to12Hour(parts.hour24);
  return `${hour12}:${pad2(parts.minute)} ${period}`;
}

export function formatManualDateString(parts: ZonedDateParts): string {
  return `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year}`;
}

/**
 * Parses manual date entry in DD/MM/YYYY, DD-MM-YYYY, or YYYY-MM-DD format.
 */
export function parseManualDateInput(raw: string): ZonedDateParts | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1], 10);
    const month = Number.parseInt(isoMatch[2], 10);
    const day = Number.parseInt(isoMatch[3], 10);
    return isValidCalendarDate(year, month, day) ? { year, month, day } : null;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const day = Number.parseInt(dmyMatch[1], 10);
    const month = Number.parseInt(dmyMatch[2], 10);
    const year = Number.parseInt(dmyMatch[3], 10);
    return isValidCalendarDate(year, month, day) ? { year, month, day } : null;
  }

  return null;
}

/**
 * Builds a Sunday-to-Saturday month grid (always 5 or 6 full weeks = 35 or 42 cells).
 */
export function buildCalendarMonthGrid(year: number, month: number): CalendarCell[] {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const totalDays = daysInMonth(year, month);

  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonthDays = daysInMonth(prevYear, prevMonth);

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  const cells: CalendarCell[] = [];

  for (let i = firstDow - 1; i >= 0; i--) {
    cells.push({
      year: prevYear,
      month: prevMonth,
      day: prevMonthDays - i,
      inCurrentMonth: false,
    });
  }

  for (let d = 1; d <= totalDays; d++) {
    cells.push({
      year,
      month,
      day: d,
      inCurrentMonth: true,
    });
  }

  const remaining = (7 - (cells.length % 7)) % 7;
  for (let d = 1; d <= remaining; d++) {
    cells.push({
      year: nextYear,
      month: nextMonth,
      day: d,
      inCurrentMonth: false,
    });
  }

  return cells;
}

export function isSameDate(a: ZonedDateParts | null, b: ZonedDateParts | null): boolean {
  if (!a || !b) return false;
  return a.year === b.year && a.month === b.month && a.day === b.day;
}
