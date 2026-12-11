import { Calendar, Clock, Keyboard } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { pad2, to12Hour, to24Hour, type ZonedTimeParts } from '../lib/dateTimeParts.ts';

interface MaterialTimePickerDialogProps {
  open: boolean;
  value: ZonedTimeParts | null;
  selectedDateLabel?: string | null;
  onBackToDate?: () => void;
  onCancel: () => void;
  onConfirm: (time: ZonedTimeParts) => void;
}

type ActiveSegment = 'hour' | 'minute';
type InputMode = 'dial' | 'keyboard';

const DIAL_SIZE = 256;
const DIAL_CENTER = DIAL_SIZE / 2;
const NUMBER_RADIUS = 96;
const HOUR_NUMBERS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTE_NUMBERS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const;

function polarToDialXY(angleDeg: number, radius: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: DIAL_CENTER + Math.cos(rad) * radius,
    y: DIAL_CENTER + Math.sin(rad) * radius,
  };
}

export function MaterialTimePickerDialog({
  open,
  value,
  selectedDateLabel = null,
  onBackToDate,
  onCancel,
  onConfirm,
}: MaterialTimePickerDialogProps) {
  const initial12 = to12Hour(value?.hour24 ?? 9);
  const [hour12, setHour12] = useState<number>(initial12.hour12);
  const [minute, setMinute] = useState<number>(value?.minute ?? 0);
  const [period, setPeriod] = useState<'AM' | 'PM'>(initial12.period);
  const [activeSegment, setActiveSegment] = useState<ActiveSegment>('hour');
  const [inputMode, setInputMode] = useState<InputMode>('dial');

  // Manual keyboard fields
  const [hourInput, setHourInput] = useState<string>(pad2(initial12.hour12));
  const [minuteInput, setMinuteInput] = useState<string>(pad2(value?.minute ?? 0));
  const [manualError, setManualError] = useState<string | null>(null);

  const dialRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const hourInputRef = useRef<HTMLInputElement | null>(null);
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

  // Reset draft whenever dialog opens so cancelled edits never leak
  useEffect(() => {
    clearAutoConfirmTimer();
    if (!open) return;
    const h24 = value?.hour24 ?? 9;
    const m = value?.minute ?? 0;
    const converted = to12Hour(h24);
    setHour12(converted.hour12);
    setMinute(m);
    setPeriod(converted.period);
    setActiveSegment('hour');
    setInputMode('dial');
    setHourInput(pad2(converted.hour12));
    setMinuteInput(pad2(m));
    setManualError(null);
  }, [open, value]);

  // Capture Escape before underlying modals receive it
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
    if (open && inputMode === 'keyboard') {
      const timer = window.setTimeout(() => {
        hourInputRef.current?.focus();
        hourInputRef.current?.select();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [open, inputMode]);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number): { nextHour12: number; nextMinute: number } | null => {
      const el = dialRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;

      // Angle in degrees where 12 o'clock is 0 deg, clockwise 0..360
      let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (angleDeg < 0) angleDeg += 360;

      if (activeSegment === 'hour') {
        const step = Math.round(angleDeg / 30) % 12;
        const nextHour = step === 0 ? 12 : step;
        setHour12(nextHour);
        setHourInput(pad2(nextHour));
        return { nextHour12: nextHour, nextMinute: minute };
      } else {
        const nextMinute = Math.round(angleDeg / 6) % 60;
        setMinute(nextMinute);
        setMinuteInput(pad2(nextMinute));
        return { nextHour12: hour12, nextMinute };
      }
    },
    [activeSegment, hour12, minute],
  );

  const handleDialPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    clearAutoConfirmTimer();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromPointer(e.clientX, e.clientY);
  };

  const handleDialPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  const handleDialPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const picked = updateFromPointer(e.clientX, e.clientY);
    if (activeSegment === 'hour') {
      setActiveSegment('minute');
    } else if (picked) {
      clearAutoConfirmTimer();
      const finalHour24 = to24Hour(picked.nextHour12, period);
      const finalMinute = picked.nextMinute;
      autoConfirmTimerRef.current = window.setTimeout(() => {
        autoConfirmTimerRef.current = null;
        onConfirm({ hour24: finalHour24, minute: finalMinute });
      }, 140);
    }
  };

  const handleToggleInputMode = () => {
    if (inputMode === 'dial') {
      setHourInput(pad2(hour12));
      setMinuteInput(pad2(minute));
      setManualError(null);
      setInputMode('keyboard');
    } else {
      const hNum = Number.parseInt(hourInput, 10);
      const mNum = Number.parseInt(minuteInput, 10);
      if (Number.isInteger(hNum) && hNum >= 1 && hNum <= 12) {
        setHour12(hNum);
      }
      if (Number.isInteger(mNum) && mNum >= 0 && mNum <= 59) {
        setMinute(mNum);
      }
      setManualError(null);
      setInputMode('dial');
    }
  };

  const handleConfirm = () => {
    clearAutoConfirmTimer();
    if (inputMode === 'keyboard') {
      const hNum = Number.parseInt(hourInput, 10);
      const mNum = Number.parseInt(minuteInput, 10);
      if (!Number.isInteger(hNum) || hNum < 1 || hNum > 12) {
        setManualError('Hour must be between 1 and 12.');
        return;
      }
      if (!Number.isInteger(mNum) || mNum < 0 || mNum > 59) {
        setManualError('Minute must be between 00 and 59.');
        return;
      }
      onConfirm({ hour24: to24Hour(hNum, period), minute: mNum });
      return;
    }

    onConfirm({ hour24: to24Hour(hour12, period), minute });
  };

  const handleCancel = () => {
    clearAutoConfirmTimer();
    onCancel();
  };

  if (!open || typeof document === 'undefined') return null;

  const selectedAngleDeg =
    activeSegment === 'hour' ? (hour12 % 12) * 30 : minute * 6;
  const tipPos = polarToDialXY(selectedAngleDeg, NUMBER_RADIUS);
  const isNonFiveMinute = activeSegment === 'minute' && minute % 5 !== 0;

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
        aria-label="Select Time"
        className="w-full max-w-[336px] rounded-[28px] bg-white dark:bg-[#1C1A24] text-[#1D1B20] dark:text-[#F5F2FA] shadow-[0_20px_50px_rgba(17,12,34,0.28)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)] border border-black/[0.06] dark:border-white/[0.08] px-6 pt-5 pb-4 transition-all duration-150"
      >
        {/* Top Title & Optional Selected Date Context */}
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] font-medium tracking-[0.01em] text-[#49454F] dark:text-[#BDB6CA]">
            {inputMode === 'keyboard' ? 'Enter time' : 'Select Time'}
          </p>
          {selectedDateLabel &&
            (onBackToDate ? (
              <button
                type="button"
                onClick={onBackToDate}
                title="Change selected date"
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#8215F5] dark:text-[#C4A5FF] hover:underline cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>{selectedDateLabel}</span>
              </button>
            ) : (
              <span className="text-[12px] font-medium text-[#49454F] dark:text-[#BDB6CA]">
                {selectedDateLabel}
              </span>
            ))}
        </div>

        {/* Large Digital Time Readout + AM/PM Selector */}
        {inputMode === 'dial' ? (
          <div className="mt-4 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 flex-1">
              <button
                type="button"
                onClick={() => setActiveSegment('hour')}
                aria-label={`Hour ${hour12}`}
                aria-pressed={activeSegment === 'hour'}
                className={`flex-1 h-[72px] rounded-2xl text-[42px] leading-none font-medium tabular-nums flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                  activeSegment === 'hour'
                    ? 'bg-[#EADDFF] text-[#381E72] ring-1 ring-[#8215F5]/25 dark:bg-[#8215F5]/30 dark:text-[#F3EBFF] dark:ring-[#C4A5FF]/35'
                    : 'bg-[#EFEBF5] text-[#1D1B20] hover:bg-[#E7E0F1] dark:bg-[#282534] dark:text-[#E7E2F0] dark:hover:bg-[#312D40]'
                }`}
              >
                {pad2(hour12)}
              </button>

              <span
                aria-hidden="true"
                className="text-[38px] leading-none font-medium text-[#1D1B20] dark:text-[#F5F2FA] pb-1 select-none"
              >
                :
              </span>

              <button
                type="button"
                onClick={() => setActiveSegment('minute')}
                aria-label={`Minute ${pad2(minute)}`}
                aria-pressed={activeSegment === 'minute'}
                className={`flex-1 h-[72px] rounded-2xl text-[42px] leading-none font-medium tabular-nums flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                  activeSegment === 'minute'
                    ? 'bg-[#EADDFF] text-[#381E72] ring-1 ring-[#8215F5]/25 dark:bg-[#8215F5]/30 dark:text-[#F3EBFF] dark:ring-[#C4A5FF]/35'
                    : 'bg-[#EFEBF5] text-[#1D1B20] hover:bg-[#E7E0F1] dark:bg-[#282534] dark:text-[#E7E2F0] dark:hover:bg-[#312D40]'
                }`}
              >
                {pad2(minute)}
              </button>
            </div>

            {/* AM / PM Vertical Segmented Control */}
            <div className="w-[54px] h-[72px] rounded-xl border border-[#79747E]/40 dark:border-white/[0.14] overflow-hidden flex flex-col shrink-0">
              <button
                type="button"
                onClick={() => setPeriod('AM')}
                aria-pressed={period === 'AM'}
                className={`flex-1 text-[13px] font-semibold transition-colors cursor-pointer ${
                  period === 'AM'
                    ? 'bg-[#EADDFF] text-[#381E72] dark:bg-[#8215F5]/35 dark:text-[#F3EBFF]'
                    : 'bg-transparent text-[#49454F] dark:text-[#A9A2B8] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                AM
              </button>
              <div className="h-px bg-[#79747E]/35 dark:bg-white/[0.12]" />
              <button
                type="button"
                onClick={() => setPeriod('PM')}
                aria-pressed={period === 'PM'}
                className={`flex-1 text-[13px] font-semibold transition-colors cursor-pointer ${
                  period === 'PM'
                    ? 'bg-[#EADDFF] text-[#381E72] dark:bg-[#8215F5]/35 dark:text-[#F3EBFF]'
                    : 'bg-transparent text-[#49454F] dark:text-[#A9A2B8] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                PM
              </button>
            </div>
          </div>
        ) : (
          /* Manual Keyboard Entry Mode */
          <div className="mt-4 space-y-3">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-1.5 flex-1">
                <div className="flex-1">
                  <input
                    ref={hourInputRef}
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    value={hourInput}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/\D/g, '').slice(0, 2);
                      setHourInput(clean);
                      setManualError(null);
                      const parsed = Number.parseInt(clean, 10);
                      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 12) {
                        setHour12(parsed);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleConfirm();
                      }
                    }}
                    aria-label="Hour"
                    className="w-full h-[68px] rounded-2xl bg-[#EFEBF5] dark:bg-[#282534] border-2 border-[#8215F5]/75 dark:border-[#C4A5FF]/70 text-center text-[36px] font-medium tabular-nums text-[#1D1B20] dark:text-[#F5F2FA] focus:outline-none focus:border-[#8215F5]"
                  />
                  <span className="mt-1.5 block text-[11px] text-[#49454F] dark:text-[#A9A2B8]">
                    Hour
                  </span>
                </div>

                <span
                  aria-hidden="true"
                  className="text-[36px] leading-[64px] font-medium text-[#1D1B20] dark:text-[#F5F2FA] select-none"
                >
                  :
                </span>

                <div className="flex-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    value={minuteInput}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/\D/g, '').slice(0, 2);
                      setMinuteInput(clean);
                      setManualError(null);
                      const parsed = Number.parseInt(clean, 10);
                      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 59) {
                        setMinute(parsed);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleConfirm();
                      }
                    }}
                    aria-label="Minute"
                    className="w-full h-[68px] rounded-2xl bg-[#EFEBF5] dark:bg-[#282534] border-2 border-transparent focus:border-[#8215F5] text-center text-[36px] font-medium tabular-nums text-[#1D1B20] dark:text-[#F5F2FA] focus:outline-none"
                  />
                  <span className="mt-1.5 block text-[11px] text-[#49454F] dark:text-[#A9A2B8]">
                    Minute
                  </span>
                </div>
              </div>

              <div className="w-[54px] h-[68px] rounded-xl border border-[#79747E]/40 dark:border-white/[0.14] overflow-hidden flex flex-col shrink-0">
                <button
                  type="button"
                  onClick={() => setPeriod('AM')}
                  aria-pressed={period === 'AM'}
                  className={`flex-1 text-[13px] font-semibold transition-colors cursor-pointer ${
                    period === 'AM'
                      ? 'bg-[#EADDFF] text-[#381E72] dark:bg-[#8215F5]/35 dark:text-[#F3EBFF]'
                      : 'bg-transparent text-[#49454F] dark:text-[#A9A2B8]'
                  }`}
                >
                  AM
                </button>
                <div className="h-px bg-[#79747E]/35 dark:bg-white/[0.12]" />
                <button
                  type="button"
                  onClick={() => setPeriod('PM')}
                  aria-pressed={period === 'PM'}
                  className={`flex-1 text-[13px] font-semibold transition-colors cursor-pointer ${
                    period === 'PM'
                      ? 'bg-[#EADDFF] text-[#381E72] dark:bg-[#8215F5]/35 dark:text-[#F3EBFF]'
                      : 'bg-transparent text-[#49454F] dark:text-[#A9A2B8]'
                  }`}
                >
                  PM
                </button>
              </div>
            </div>

            {manualError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{manualError}</p>
            )}
          </div>
        )}

        {/* Interactive Circular Clock Dial */}
        {inputMode === 'dial' && (
          <div className="mt-6 mb-3 flex justify-center">
            <div
              ref={dialRef}
              onPointerDown={handleDialPointerDown}
              onPointerMove={handleDialPointerMove}
              onPointerUp={handleDialPointerUp}
              onPointerCancel={() => {
                draggingRef.current = false;
              }}
              role="slider"
              aria-label={activeSegment === 'hour' ? 'Select hour' : 'Select minute'}
              aria-valuemin={activeSegment === 'hour' ? 1 : 0}
              aria-valuemax={activeSegment === 'hour' ? 12 : 59}
              aria-valuenow={activeSegment === 'hour' ? hour12 : minute}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (activeSegment === 'hour') {
                    const next = hour12 === 12 ? 1 : hour12 + 1;
                    setHour12(next);
                    setHourInput(pad2(next));
                  } else {
                    const next = (minute + 1) % 60;
                    setMinute(next);
                    setMinuteInput(pad2(next));
                  }
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  if (activeSegment === 'hour') {
                    const next = hour12 === 1 ? 12 : hour12 - 1;
                    setHour12(next);
                    setHourInput(pad2(next));
                  } else {
                    const next = (minute + 59) % 60;
                    setMinute(next);
                    setMinuteInput(pad2(next));
                  }
                }
              }}
              className="relative rounded-full bg-[#F1EEF6] dark:bg-[#262332] select-none touch-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5]"
              style={{ width: DIAL_SIZE, height: DIAL_SIZE }}
            >
              {/* Clock Hand SVG (center dot + connector line + active indicator circle) */}
              <svg
                width={DIAL_SIZE}
                height={DIAL_SIZE}
                viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
                className="absolute inset-0 pointer-events-none"
                aria-hidden="true"
              >
                <line
                  x1={DIAL_CENTER}
                  y1={DIAL_CENTER}
                  x2={tipPos.x}
                  y2={tipPos.y}
                  stroke="#8215F5"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <circle cx={DIAL_CENTER} cy={DIAL_CENTER} r="4.5" fill="#8215F5" />
                <circle cx={tipPos.x} cy={tipPos.y} r="22" fill="#8215F5" />
                {isNonFiveMinute && (
                  <circle cx={tipPos.x} cy={tipPos.y} r="3" fill="#FFFFFF" />
                )}
              </svg>

              {/* Dial Numbers */}
              {(activeSegment === 'hour' ? HOUR_NUMBERS : MINUTE_NUMBERS).map((num, idx) => {
                const angleDeg = idx * 30;
                const pos = polarToDialXY(angleDeg, NUMBER_RADIUS);
                const isSelected =
                  activeSegment === 'hour' ? hour12 === num : minute === num;
                const label = activeSegment === 'hour' ? String(num) : pad2(num);

                return (
                  <span
                    key={label}
                    style={{
                      left: `${pos.x}px`,
                      top: `${pos.y}px`,
                    }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-[15px] tabular-nums pointer-events-none transition-colors duration-100 ${
                      isSelected
                        ? 'text-white font-semibold'
                        : 'text-[#1D1B20] dark:text-[#EAE5F4] font-medium'
                    }`}
                  >
                    {label}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Footer Bar: Keyboard/Clock Toggle + Cancel / OK */}
        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            onClick={handleToggleInputMode}
            aria-label={
              inputMode === 'dial'
                ? 'Switch to manual keyboard time entry'
                : 'Switch to clock dial'
            }
            title={inputMode === 'dial' ? 'Type time manually' : 'Use clock dial'}
            className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center text-[#49454F] dark:text-[#CFC8DC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            {inputMode === 'dial' ? (
              <Keyboard className="w-[19px] h-[19px]" />
            ) : (
              <Clock className="w-[19px] h-[19px]" />
            )}
          </button>

          <div className="flex items-center gap-1.5">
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
      </div>
    </div>,
    document.body,
  );
}
