import type { Repeat, ScheduleForm } from '@/data';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib';
import { SelectField, Field, inputClass } from '@/forms';
import { DayPicker } from './ScheduleDayPicker';

const REPEATS = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'On chosen days' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'interval', label: 'Every few minutes or hours' },
  { value: 'once', label: 'Once' },
] as const;

const MONTH_DAYS = [
  ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })),
  { value: 'last', label: 'Last day' },
];

const isRepeat = (value: string): value is Repeat => REPEATS.some((r) => r.value === value);

type FieldsProps = {
  form: ScheduleForm;
  update: (patch: Partial<ScheduleForm>) => void;
  mayEdit: boolean;
};

export function ScheduleTimingFields({
  form,
  update,
  mayEdit,
  zoned,
}: FieldsProps & { zoned: boolean }) {
  return (
    <>
      <Field label="Repeat" htmlFor="schedule-repeat">
        <SelectField
          id="schedule-repeat"
          label="Repeat"
          value={form.repeat}
          options={REPEATS}
          disabled={!mayEdit}
          onChange={(next) => update({ repeat: isRepeat(next) ? next : 'daily' })}
        />
      </Field>
      {form.repeat === 'weekly' && (
        <Field label="On">
          <DayPicker days={form.days} onChange={(days) => update({ days })} />
        </Field>
      )}
      {form.repeat === 'monthly' && (
        <Field
          label="Day of the month"
          htmlFor="schedule-day"
          hint="In a shorter month, a day it doesn’t have runs on its last day."
        >
          <SelectField
            id="schedule-day"
            label="Day of the month"
            value={form.day}
            options={MONTH_DAYS}
            disabled={!mayEdit}
            onChange={(day) => update({ day })}
          />
        </Field>
      )}
      {['daily', 'weekly', 'monthly'].includes(form.repeat) && (
        <Field label="Time" htmlFor="schedule-time">
          <input
            id="schedule-time"
            type="time"
            required
            value={form.time}
            onChange={(e) => update({ time: e.target.value })}
            className={cn(inputClass, 'max-w-36')}
          />
        </Field>
      )}
      {form.repeat === 'interval' && (
        <IntervalFields form={form} update={update} mayEdit={mayEdit} />
      )}
      {form.repeat === 'once' && (
        <Field label="When" htmlFor="schedule-at" hint="In this device’s time.">
          <input
            id="schedule-at"
            type="datetime-local"
            required
            value={form.at}
            onChange={(e) => update({ at: e.target.value })}
            className={inputClass}
          />
        </Field>
      )}
      {zoned && (
        <Field label="Timezone" htmlFor="schedule-zone">
          <input
            id="schedule-zone"
            required
            value={form.zone}
            onChange={(e) => update({ zone: e.target.value })}
            maxLength={100}
            className={inputClass}
          />
        </Field>
      )}
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">Call my iPhone</span>
          <span className="text-xs text-muted-foreground">
            Ring like a phone call once the reply is ready (needs Calls on in Settings)
          </span>
        </span>
        <Switch
          checked={form.callMe}
          onCheckedChange={(callMe) => update({ callMe })}
          aria-label="Call my iPhone"
          disabled={!mayEdit}
        />
      </label>
    </>
  );
}

function IntervalFields({ form, update, mayEdit }: FieldsProps) {
  return (
    <>
      <Field
        label="Every (minutes)"
        htmlFor="schedule-minutes"
        hint="At least 5. 120 is every two hours."
      >
        <input
          id="schedule-minutes"
          type="number"
          min={5}
          step={5}
          required
          value={form.minutes}
          onChange={(e) => update({ minutes: e.target.value })}
          className={cn(inputClass, 'max-w-36')}
        />
      </Field>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">Only at certain times</span>
          <span className="text-xs text-muted-foreground">Chosen days, between two times</span>
        </span>
        <Switch
          checked={form.windowed}
          onCheckedChange={(windowed) => update({ windowed })}
          aria-label="Only at certain times"
          disabled={!mayEdit}
        />
      </label>
      {form.windowed && <WindowFields form={form} update={update} />}
    </>
  );
}

function WindowFields({ form, update }: Omit<FieldsProps, 'mayEdit'>) {
  return (
    <>
      <Field label="On">
        <DayPicker days={form.days} onChange={(days) => update({ days })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="From" htmlFor="schedule-start">
          <input
            id="schedule-start"
            type="time"
            required
            value={form.start}
            onChange={(e) => update({ start: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Until" htmlFor="schedule-end">
          <input
            id="schedule-end"
            type="time"
            required
            value={form.end}
            onChange={(e) => update({ end: e.target.value })}
            className={inputClass}
          />
        </Field>
        {form.end < form.start && (
          <p className="col-span-2 -mt-2 text-xs text-muted-foreground">
            Runs past midnight into the next morning.
          </p>
        )}
      </div>
    </>
  );
}
