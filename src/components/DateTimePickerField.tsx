import { CalendarClock } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  format12HourTime,
  formatMaterialDateHeadline,
  formatShortDateTrigger,
  getDateTimePartsInTimezone,
  zonedPartsToIso,
  type ZonedDateParts,
  type ZonedTimeParts,
} from '../lib/dateTimeParts.ts';
import { MaterialDatePickerDialog } from './MaterialDatePickerDialog.tsx';
import { MaterialTimePickerDialog } from './MaterialTimePickerDialog.tsx';

interface DateTimePickerFieldProps {
  /** ISO datetime string (e.g. "2026-08-17T04:30:00.000Z") or null/empty */
  value: string | null | undefined;
  timezone: string;
  onChange: (nextIso: string | null) => void;
  /** Compact sizing for inline rows like additional reminders or recommendation editors */
  compact?: boolean;
  placeholder?: string;
}

type PickerStep = 'closed' | 'date' | 'time';

export function DateTimePickerField({
  value,
  timezone,
  onChange,
  compact = false,
  placeholder = 'Choose date & time',
}: DateTimePickerFieldProps) {
  const [step, setStep] = useState<PickerStep>('closed');
  const [pendingDate, setPendingDate] = useState<ZonedDateParts | null>(null);

  const tz = timezone || 'Asia/Kolkata';

  const currentParts = useMemo(() => {
    if (!value) return null;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return null;
    return getDateTimePartsInTimezone(d, tz);
  }, [value, tz]);

  const currentDateParts: ZonedDateParts | null = currentParts
    ? { year: currentParts.year, month: currentParts.month, day: currentParts.day }
    : null;

  const currentTimeParts: ZonedTimeParts | null = currentParts
    ? { hour24: currentParts.hour24, minute: currentParts.minute }
    : null;

  const getDefaultTimeParts = (): ZonedTimeParts => {
    const nowParts = getDateTimePartsInTimezone(new Date(), tz);
    return { hour24: (nowParts.hour24 + 1) % 24, minute: 0 };
  };

  const handleOpenFlow = () => {
    setPendingDate(currentDateParts);
    setStep('date');
  };

  // Step 1 -> Step 2: hold chosen date and automatically open the time picker
  const handleConfirmDate = (pickedDate: ZonedDateParts) => {
    setPendingDate(pickedDate);
    setStep('time');
  };

  // Step 2 -> Done: combine picked date + picked time, commit, and close back to the page
  const handleConfirmTime = (pickedTime: ZonedTimeParts) => {
    const dateToUse = pendingDate ?? currentDateParts ?? getDateTimePartsInTimezone(new Date(), tz);
    const combinedIso = zonedPartsToIso(
      {
        year: dateToUse.year,
        month: dateToUse.month,
        day: dateToUse.day,
        hour24: pickedTime.hour24,
        minute: pickedTime.minute,
      },
      tz,
    );
    setStep('closed');
    setPendingDate(null);
    onChange(combinedIso);
  };

  // Cancelling at either step discards pending changes without touching the saved value
  const handleCancelFlow = () => {
    setStep('closed');
    setPendingDate(null);
  };

  const formattedCombined = currentDateParts && currentTimeParts
    ? `${formatShortDateTrigger(currentDateParts)} · ${format12HourTime(currentTimeParts)}`
    : null;

  const btnHeight = compact ? 'h-9 px-3 text-xs rounded-lg' : 'h-10 px-3.5 text-sm rounded-xl';

  return (
    <>
      <button
        type="button"
        onClick={handleOpenFlow}
        className={`w-full ${btnHeight} bg-surface hover:bg-elevated/60 border border-edge-strong focus:outline-none focus-visible:border-[#8215F5] flex items-center gap-2.5 text-left transition-colors cursor-pointer min-w-0`}
      >
        <CalendarClock className="w-4 h-4 text-accent-soft shrink-0" />
        <span
          className={`flex-1 truncate tabular-nums ${
            formattedCombined ? 'text-ink font-medium' : 'text-ink-faint'
          }`}
        >
          {formattedCombined ?? placeholder}
        </span>
      </button>

      <MaterialDatePickerDialog
        open={step === 'date'}
        value={pendingDate ?? currentDateParts}
        timezone={tz}
        onCancel={handleCancelFlow}
        onConfirm={handleConfirmDate}
      />

      <MaterialTimePickerDialog
        open={step === 'time'}
        value={currentTimeParts ?? getDefaultTimeParts()}
        selectedDateLabel={pendingDate ? formatMaterialDateHeadline(pendingDate) : null}
        onBackToDate={() => setStep('date')}
        onCancel={handleCancelFlow}
        onConfirm={handleConfirmTime}
      />
    </>
  );
}
