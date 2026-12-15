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
      <select
        id={id}
        data-setting-timezone
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-0 flex-1 rounded-[10px] border border-input bg-background px-2.5 text-base text-foreground outline-none focus:border-ring"
      >
        <option value="" disabled>
          Choose a timezone…
        </option>
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zoneLabel(zone)}
          </option>
        ))}
      </select>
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
