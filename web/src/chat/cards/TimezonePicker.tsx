import { SelectField } from '@/forms';
import { deviceZone, zoneLabel } from './timezone-choices';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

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
      <Label htmlFor={id} className="sr-only">
        Workspace timezone
      </Label>
      <SelectField
        id={id}
        required
        value={value}
        onChange={onChange}
        placeholder="Choose a timezone…"
        options={zones.map((zone) => ({ value: zone, label: zoneLabel(zone) }))}
        className="flex-1"
      />
      <Button
        onClick={() => onChange(deviceZone())}
        variant="ghost"
        size="lg"
        className="px-3 text-foreground/85"
      >
        Use this device’s ({deviceZone()})
      </Button>
    </div>
  );
}
