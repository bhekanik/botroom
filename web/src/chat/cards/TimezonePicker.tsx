import { SelectField } from '@/forms';
import { deviceZone, zoneLabel } from './timezone-choices';

export function TimezonePicker({
  id,
  zones,
  value,
  onChange,
}: {
  id: string;
  zones: string[];
  value: string;
  onChange: (zone: string) => void;
}) {
  return (
    <div className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-center">
      <label htmlFor={id} className="sr-only">
        Workspace timezone
      </label>
      <SelectField
        id={id}
        required
        value={value}
        onChange={onChange}
        placeholder="Choose a timezone…"
        options={zones.map((zone) => ({ value: zone, label: zoneLabel(zone) }))}
        className="flex-1"
      />
      <button
        type="button"
        onClick={() => onChange(deviceZone())}
        className="h-9 shrink-0 rounded-[8px] px-3 text-sm text-foreground/85 transition-colors duration-[120ms] hover:bg-accent"
      >
        Use this device’s ({deviceZone()})
      </button>
    </div>
  );
}
