import { useState } from 'react';
import type { ManagedConnections } from '../../../contracts/generated/api-types.generated.ts';
import { googleServiceOptions, type Services } from './google-services';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldLegend, FieldSet } from '@/components/ui/field';

type Access = ManagedConnections['apps'][number]['connections'][number]['access'];

export function GoogleServicePicker({
  access,
  busy,
  onCancel,
  onContinue,
}: {
  access?: Access;
  busy: boolean;
  onCancel: () => void;
  onContinue: (services: Services) => Promise<void>;
}) {
  const allServiceIds = googleServiceOptions.map((option) => option.id);
  const [selected, setSelected] = useState<Services>(() =>
    access === undefined
      ? allServiceIds
      : googleServiceOptions
          .filter((option) => access.some((permission) => permission.startsWith(option.id + '_')))
          .map((option) => option.id),
  );
  const checkedServices = new Set(selected);
  const allSelected = selected.length === allServiceIds.length;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && selected.length) void onContinue(selected);
      }}
    >
      <FieldSet disabled={busy} className="gap-2">
        <FieldLegend className="mb-1">Choose Google services</FieldLegend>
        <div className="flex justify-end">
          <Button
            variant="link"
            className="no-underline hover:underline text-xs text-muted-foreground"
            onClick={() => setSelected(allSelected ? [] : allServiceIds)}
          >
            {allSelected ? 'Clear all' : 'Select all'}
          </Button>
        </div>
        {googleServiceOptions.map(({ id, label, description }) => (
          <Label key={id} className="items-start font-normal">
            <Checkbox
              className="mt-0.5"
              checked={checkedServices.has(id)}
              onCheckedChange={(checked) =>
                setSelected((previous) =>
                  checked ? [...previous, id] : previous.filter((service) => service !== id),
                )
              }
            />
            <span>
              {label} <span className="block text-muted-foreground">{description}</span>
            </span>
          </Label>
        ))}
      </FieldSet>
      <p className="text-sm text-muted-foreground">
        Google will ask you to approve access to the services you choose.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !selected.length}>
          Continue to Google<span className="sr-only"> (opens a new tab)</span>
        </Button>
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
