import { EVERY_DAY, WEEK, WEEKDAYS } from '@/data';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

export function DayPicker({
  days,
  onChange,
  label = 'Days',
}: {
  days: number[];
  onChange: (days: number[]) => void;
  label?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ToggleGroup
        multiple
        aria-label={label}
        size="lg"
        spacing={1.5}
        value={days.map(String)}
        onValueChange={(next) => onChange(next.map(Number).sort((a, b) => a - b))}
      >
        {WEEK.map(({ day, short, letter }) => (
          <ToggleGroupItem
            key={day}
            value={String(day)}
            aria-label={short}
            className="w-9 rounded-full bg-accent/70 px-0 text-muted-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {letter}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex gap-1">
        {[
          { label: 'Weekdays', value: WEEKDAYS },
          { label: 'Every day', value: EVERY_DAY },
        ].map((preset) => (
          <Button
            key={preset.label}
            onClick={() => onChange([...preset.value])}
            variant="ghost"
            size="sm"
          >
            {preset.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
