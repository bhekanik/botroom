import { useId } from 'react';
import { cn } from '@/lib';
import { Disclosure, fieldClass } from '@/forms';
import type { ProviderDraft } from './custom-provider-draft';
import { FILTER_HELP } from './custom-provider-reload';

export function ProviderAdvanced({
  draft,
  ollama,
  onChange,
}: {
  draft: ProviderDraft;
  ollama: boolean;
  onChange: (change: Partial<ProviderDraft>) => void;
}) {
  const ids = { filter: useId(), filterHelp: useId(), via: useId() };
  return (
    <Disclosure summary="Advanced">
      <div className="flex flex-col gap-3">
        {!ollama && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.filter} className="text-sm text-muted-foreground">
              Model filter <span>(optional)</span>
            </label>
            <input
              id={ids.filter}
              autoComplete="off"
              spellCheck={false}
              maxLength={2000}
              value={draft.filter}
              aria-describedby={ids.filterHelp}
              onChange={(event) => onChange({ filter: event.target.value })}
              className={cn(fieldClass, 'font-mono text-sm')}
            />
            <p id={ids.filterHelp} className="text-sm text-muted-foreground">
              {FILTER_HELP}
            </p>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.via} className="text-sm text-muted-foreground">
            Reach it through an IP address <span>(optional)</span>
          </label>
          <input
            id={ids.via}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            value={draft.reachVia}
            onChange={(event) => onChange({ reachVia: event.target.value })}
            className={cn(fieldClass, 'font-mono text-sm')}
          />
          <p className="text-sm text-muted-foreground">
            Connects to this address instead of looking the name up, such as a private network
            address. The certificate is still checked against the address above.
          </p>
        </div>
      </div>
    </Disclosure>
  );
}
