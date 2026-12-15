import { EVERY_DAY, WEEK, WEEKDAYS } from '@/data';
import { cn } from '@/lib';

export function DayPicker({
  days,
  onChange,
  label = 'Days',
}: {
  days: number[];
  onChange: (days: number[]) => void;
  label?: string;
}) {
  const toggle = (day: number) =>
    onChange(
      days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b),
    );
  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label={label} className="flex gap-1.5">
        {WEEK.map(({ day, short, letter }) => (
          <button
            key={day}
            type="button"
            aria-pressed={days.includes(day)}
            aria-label={short}
            onClick={() => toggle(day)}
            className={cn(
              'size-9 shrink-0 rounded-full text-sm font-medium transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              days.includes(day)
                ? 'bg-primary text-primary-foreground'
                : 'bg-accent/70 text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {letter}
          </button>
        ))}
      </div>
      <div className="flex gap-1">
        {[
          { label: 'Weekdays', value: WEEKDAYS },
          { label: 'Every day', value: EVERY_DAY },
        ].map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => onChange([...preset.value])}
            className="h-7 rounded-[6px] px-2 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  );
}
