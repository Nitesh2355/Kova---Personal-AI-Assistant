import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  buildCalendarMonthGrid,
  daysInMonth,
  formatManualDateString,
  formatMaterialDateHeadline,
  getTodayPartsInTimezone,
  isSameDate,
  MONTH_NAMES_FULL,
  MONTH_NAMES_SHORT,
  parseManualDateInput,
  WEEKDAY_SHORT_LETTERS,
  type ZonedDateParts,
} from '../lib/dateTimeParts.ts';

interface MaterialDatePickerDialogProps {
  open: boolean;
  value: ZonedDateParts | null;
  timezone: string;
  onCancel: () => void;
  onConfirm: (date: ZonedDateParts) => void;
}

type DatePickerMode = 'calendar' | 'monthYear' | 'manual';

export function MaterialDatePickerDialog({
  open,
  value,
  timezone,
  onCancel,
  onConfirm,
}: MaterialDatePickerDialogProps) {
  const today = useMemo(() => getTodayPartsInTimezone(timezone), [timezone]);

  const [draftDate, setDraftDate] = useState<ZonedDateParts>(value ?? today);
  const [viewYear, setViewYear] = useState<number>((value ?? today).year);
  const [viewMonth, setViewMonth] = useState<number>((value ?? today).month);
  const [mode, setMode] = useState<DatePickerMode>('calendar');
  const [manualText, setManualText] = useState<string>(formatManualDateString(value ?? today));
  const [manualError, setManualError] = useState<string | null>(null);

  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const activeYearRef = useRef<HTMLButtonElement | null>(null);
  const autoConfirmTimerRef = useRef<number | null>(null);

  const clearAutoConfirmTimer = () => {
    if (autoConfirmTimerRef.current !== null) {
      window.clearTimeout(autoConfirmTimerRef.current);
      autoConfirmTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearAutoConfirmTimer();
  }, []);

  // Sync draft strictly when dialog opens so reopening never carries stale cancelled edits
  useEffect(() => {
    clearAutoConfirmTimer();
    if (!open) return;
    const initial = value ?? getTodayPartsInTimezone(timezone);
    setDraftDate(initial);
    setViewYear(initial.year);
    setViewMonth(initial.month);
    setMode('calendar');
    setManualText(formatManualDateString(initial));
    setManualError(null);
  }, [open, value, timezone]);

  // Capture Escape before underlying modals (e.g. QuickAddSheet) receive it
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, onCancel]);

  useEffect(() => {
    if (open && mode === 'manual') {
      const timer = window.setTimeout(() => {
        manualInputRef.current?.focus();
        manualInputRef.current?.select();
      }, 40);
      return () => window.clearTimeout(timer);
    }
    if (open && mode === 'monthYear') {
      const timer = window.setTimeout(() => {
        activeYearRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }, 20);
      return () => window.clearTimeout(timer);
    }
  }, [open, mode]);

  const calendarCells = useMemo(
    () => buildCalendarMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  const yearList = useMemo(() => {
    const startYear = Math.min(today.year - 20, draftDate.year - 5);
    const endYear = Math.max(today.year + 25, draftDate.year + 10);
    const years: number[] = [];
    for (let y = startYear; y <= endYear; y++) {
      years.push(y);
    }
    return years;
  }, [today.year, draftDate.year]);

  if (!open || typeof document === 'undefined') return null;

  const goToPrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (cellYear: number, cellMonth: number, cellDay: number) => {
    clearAutoConfirmTimer();
    const next = { year: cellYear, month: cellMonth, day: cellDay };
    setDraftDate(next);
    setViewYear(cellYear);
    setViewMonth(cellMonth);
    setManualText(formatManualDateString(next));
    setManualError(null);
    autoConfirmTimerRef.current = window.setTimeout(() => {
      autoConfirmTimerRef.current = null;
      onConfirm(next);
    }, 130);
  };

  const handleToggleManualMode = () => {
    if (mode === 'manual') {
      const parsed = parseManualDateInput(manualText);
      if (parsed) {
        setDraftDate(parsed);
        setViewYear(parsed.year);
        setViewMonth(parsed.month);
      }
      setManualError(null);
      setMode('calendar');
    } else {
      setManualText(formatManualDateString(draftDate));
      setManualError(null);
      setMode('manual');
    }
  };

  const handleManualInputChange = (val: string) => {
    setManualText(val);
    const parsed = parseManualDateInput(val);
    if (parsed) {
      setDraftDate(parsed);
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
      setManualError(null);
    } else if (manualError) {
      setManualError(null);
    }
  };

  const handleConfirm = () => {
    clearAutoConfirmTimer();
    if (mode === 'manual') {
      const parsed = parseManualDateInput(manualText);
      if (!parsed) {
        setManualError('Enter a valid date (DD/MM/YYYY or YYYY-MM-DD).');
        return;
      }
      onConfirm(parsed);
      return;
    }
    onConfirm(draftDate);
  };

  const handleCancel = () => {
    clearAutoConfirmTimer();
    onCancel();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 overscroll-contain"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Select date"
        className="w-full max-w-[344px] rounded-[28px] bg-[#F3EDF7] dark:bg-[#1E1B26] text-[#1D1B20] dark:text-[#F5F2FA] shadow-[0_20px_50px_rgba(17,12,34,0.28)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden transition-all duration-150"
      >
        {/* Material Header */}
        <div className="px-6 pt-5 pb-3.5 border-b border-black/[0.08] dark:border-white/[0.08]">
          <p className="text-[12px] font-medium tracking-[0.01em] text-[#49454F] dark:text-[#BDB6CA]">
            Select date
          </p>
          <div className="mt-3 flex items-center justify-between gap-3">
            <h3 className="font-display text-[28px] leading-[1.15] font-medium tracking-tight text-[#1D1B20] dark:text-[#F7F5FC] tabular-nums">
              {formatMaterialDateHeadline(draftDate)}
            </h3>
            <button
              type="button"
              onClick={handleToggleManualMode}
              aria-label={mode === 'manual' ? 'Switch to calendar view' : 'Switch to manual date input'}
              title={mode === 'manual' ? 'Switch to calendar' : 'Enter date manually'}
              className="w-10 h-10 -mr-2 rounded-full flex items-center justify-center text-[#49454F] dark:text-[#CFC8DC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
            >
              {mode === 'manual' ? (
                <Calendar className="w-[18px] h-[18px]" />
              ) : (
                <Pencil className="w-[18px] h-[18px]" />
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        {mode === 'manual' ? (
          <div className="px-6 pt-5 pb-4 space-y-3">
            <div>
              <label
                htmlFor="kova-manual-date-input"
                className="block text-xs font-medium text-[#6750A4] dark:text-[#C4A5FF] mb-1.5"
              >
                Date
              </label>
              <input
                ref={manualInputRef}
                id="kova-manual-date-input"
                type="text"
                inputMode="numeric"
                value={manualText}
                onChange={(e) => handleManualInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleConfirm();
                  }
                }}
                placeholder="DD/MM/YYYY"
                className={`w-full h-12 px-3.5 rounded-xl bg-white/80 dark:bg-[#14121B] border-2 text-[15px] text-[#1D1B20] dark:text-[#F5F2FA] placeholder:text-[#79747E] dark:placeholder:text-[#7B748B] focus:outline-none tabular-nums transition-colors ${
                  manualError
                    ? 'border-rose-500'
                    : 'border-[#8215F5]/75 dark:border-[#C4A5FF]/70 focus:border-[#8215F5]'
                }`}
              />
              {manualError ? (
                <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{manualError}</p>
              ) : (
                <p className="mt-1.5 text-[11px] text-[#49454F] dark:text-[#9C95AC]">
                  Format: DD/MM/YYYY (e.g. {formatManualDateString(today)})
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="px-4 pt-3 pb-2">
            {/* Month/Year Dropdown & Navigation Arrows */}
            <div className="flex items-center justify-between px-1 mb-2">
              <button
                type="button"
                onClick={() => setMode((m) => (m === 'monthYear' ? 'calendar' : 'monthYear'))}
                aria-expanded={mode === 'monthYear'}
                className="inline-flex items-center gap-1 h-10 px-2.5 rounded-full text-[14px] font-medium text-[#49454F] dark:text-[#DDD7E8] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>
                  {MONTH_NAMES_FULL[viewMonth - 1]} {viewYear}
                </span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-150 ${
                    mode === 'monthYear' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {mode === 'calendar' && (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={goToPrevMonth}
                    aria-label="Previous month"
                    className="w-10 h-10 rounded-full flex items-center justify-center text-[#49454F] dark:text-[#CFC8DC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-[18px] h-[18px]" />
                  </button>
                  <button
                    type="button"
                    onClick={goToNextMonth}
                    aria-label="Next month"
                    className="w-10 h-10 rounded-full flex items-center justify-center text-[#49454F] dark:text-[#CFC8DC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-[18px] h-[18px]" />
                  </button>
                </div>
              )}
            </div>

            {mode === 'monthYear' ? (
              <div className="space-y-3 px-1 pb-2">
                {/* Month quick grid */}
                <div>
                  <p className="text-[11px] font-medium text-[#49454F] dark:text-[#9C95AC] mb-1.5 px-1">
                    Month
                  </p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {MONTH_NAMES_SHORT.map((label, idx) => {
                      const monthNum = idx + 1;
                      const active = viewMonth === monthNum;
                      return (
                        <button
                          key={label}
                          type="button"
                          onClick={() => {
                            setViewMonth(monthNum);
                            const clampedDay = Math.min(
                              draftDate.day,
                              daysInMonth(viewYear, monthNum),
                            );
                            const next = { year: viewYear, month: monthNum, day: clampedDay };
                            setDraftDate(next);
                            setManualText(formatManualDateString(next));
                            setMode('calendar');
                          }}
                          className={`h-9 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#8215F5] text-white'
                              : 'text-[#1D1B20] dark:text-[#E6E1EE] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Year selector grid */}
                <div>
                  <p className="text-[11px] font-medium text-[#49454F] dark:text-[#9C95AC] mb-1.5 px-1">
                    Year
                  </p>
                  <div className="grid grid-cols-3 gap-1.5 max-h-[144px] overflow-y-auto pr-0.5">
                    {yearList.map((yr) => {
                      const active = viewYear === yr;
                      return (
                        <button
                          key={yr}
                          ref={active ? activeYearRef : null}
                          type="button"
                          onClick={() => {
                            setViewYear(yr);
                            const clampedDay = Math.min(
                              draftDate.day,
                              daysInMonth(yr, viewMonth),
                            );
                            const next = { year: yr, month: viewMonth, day: clampedDay };
                            setDraftDate(next);
                            setManualText(formatManualDateString(next));
                            setMode('calendar');
                          }}
                          className={`h-9 rounded-full text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#8215F5] text-white'
                              : 'text-[#1D1B20] dark:text-[#E6E1EE] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          {yr}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                {/* Sunday-to-Saturday Header */}
                <div className="grid grid-cols-7 mb-1">
                  {WEEKDAY_SHORT_LETTERS.map((letter, idx) => (
                    <div
                      key={idx}
                      className="h-9 flex items-center justify-center text-[12px] font-medium text-[#49454F] dark:text-[#A49DB5]"
                    >
                      {letter}
                    </div>
                  ))}
                </div>

                {/* Calendar Day Grid */}
                <div className="grid grid-cols-7 gap-y-0.5">
                  {calendarCells.map((cell) => {
                    const selected = isSameDate(cell, draftDate);
                    const isTodayCell = isSameDate(cell, today);
                    const key = `${cell.year}-${cell.month}-${cell.day}`;

                    return (
                      <div key={key} className="flex items-center justify-center h-10">
                        <button
                          type="button"
                          onClick={() => handleSelectDay(cell.year, cell.month, cell.day)}
                          aria-label={`${MONTH_NAMES_FULL[cell.month - 1]} ${cell.day}, ${cell.year}`}
                          aria-pressed={selected}
                          className={`w-10 h-10 rounded-full text-[13.5px] tabular-nums flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                            selected
                              ? 'bg-[#8215F5] text-white font-semibold shadow-[0_3px_10px_rgba(130,21,245,0.32)]'
                              : isTodayCell
                                ? 'border border-[#8215F5] dark:border-[#C4A5FF] text-[#8215F5] dark:text-[#C4A5FF] font-semibold hover:bg-[#8215F5]/10'
                                : cell.inCurrentMonth
                                  ? 'text-[#1D1B20] dark:text-[#F1EDF8] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                                  : 'text-[#1D1B20]/35 dark:text-[#F1EDF8]/30 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          {cell.day}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div className="px-5 pt-2 pb-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleCancel}
            className="h-10 px-4 rounded-full text-[13.5px] font-semibold text-[#8215F5] dark:text-[#C4A5FF] hover:bg-[#8215F5]/10 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="h-10 px-4 rounded-full text-[13.5px] font-semibold text-[#8215F5] dark:text-[#C4A5FF] hover:bg-[#8215F5]/10 transition-colors cursor-pointer"
          >
            OK
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
