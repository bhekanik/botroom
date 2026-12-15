import { useState } from 'react';
import type { ManagedConnections } from '../../../contracts/generated/api-types.generated.ts';
import { primaryButton, quietButton } from '@/forms';
import { googleServiceOptions, type Services } from './google-services';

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
      <fieldset disabled={busy} className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Choose Google services</legend>
        <div className="flex justify-end">
          <button
            type="button"
            className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={() => setSelected(allSelected ? [] : allServiceIds)}
          >
            {allSelected ? 'Clear all' : 'Select all'}
          </button>
        </div>
        {googleServiceOptions.map(({ id, label, description }) => (
          <label key={id} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-current"
              checked={checkedServices.has(id)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelected((previous) =>
                  checked ? [...previous, id] : previous.filter((service) => service !== id),
                );
              }}
            />
            <span>
              {label} <span className="block text-muted-foreground">{description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-muted-foreground">
        Google will ask you to approve access to the services you choose.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButton} disabled={busy || !selected.length}>
          Continue to Google<span className="sr-only"> (opens a new tab)</span>
        </button>
        <button type="button" className={quietButton} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
