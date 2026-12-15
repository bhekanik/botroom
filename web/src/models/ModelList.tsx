import { useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { TierLabel } from './TierLabel';
import {
  arrangeEntries,
  hasMeasurements,
  sortsFor,
  type ModelEntry,
  type ModelSort,
} from './model-entries';
import { MeasuredAttribution } from './MeasuredAttribution';
import type { ModelSpecial } from './ModelCombobox';

export type ModelListProps = {
  label: string;
  entries: readonly ModelEntry[];
  specials: readonly ModelSpecial[];
  value: string | null;
  onChoose: (value: string) => void;
  note?: ReactNode;
  footer?: ReactNode;
};

export function ModelList({
  label,
  entries,
  specials,
  value,
  onChoose,
  note,
  footer,
}: ModelListProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ModelSort>('recommended');
  const input = useRef<HTMLInputElement>(null);

  const sorts = useMemo(() => sortsFor(entries), [entries]);
  const activeSort = sorts.some((s) => s.id === sort) ? sort : 'recommended';
  const groups = useMemo(
    () => arrangeEntries(entries, query, activeSort),
    [entries, query, activeSort],
  );
  const measured = useMemo(() => hasMeasurements(groups.flatMap((g) => g.entries)), [groups]);
  const { lookup, keyOf } = useMemo(() => {
    const lookup = new Map<string, string>(),
      keyOf = new Map<string, string>();
    specials.forEach((s, i) => {
      lookup.set(`s${i}`, s.value);
      keyOf.set(s.value, `s${i}`);
    });
    groups
      .flatMap((g) => g.entries)
      .forEach((e, i) => {
        lookup.set(`m${i}`, e.value);
        keyOf.set(e.value, `m${i}`);
      });
    return { lookup, keyOf };
  }, [groups, specials]);
  const shownSpecials = specials.filter(
    (s) => !query.trim() || s.label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const choose = (key: string) => {
    const picked = lookup.get(key);
    if (picked !== undefined) onChoose(picked);
  };

  return (
    <Command shouldFilter={false} loop label={label} className="max-h-[min(70vh,520px)]">
      {note && <p className="px-3 pt-2 text-xs text-muted-foreground">{note}</p>}
      <CommandInput
        ref={input}
        autoFocus
        value={query}
        onValueChange={setQuery}
        placeholder="Search models"
        aria-label={`Search ${label.toLowerCase()}`}
      />
      <div
        role="group"
        aria-label="Sort models"
        className="scroll-quiet flex items-center gap-1 overflow-x-auto px-2 pb-1 pt-2"
      >
        {sorts.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={activeSort === s.id}
            onClick={() => {
              setSort(s.id);
              input.current?.focus();
            }}
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-xs transition-colors duration-[120ms]',
              activeSort === s.id
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      <CommandList className="max-h-[min(55vh,400px)]">
        <CommandEmpty>
          {query.trim() ? 'No model matches that search.' : 'No models available.'}
        </CommandEmpty>
        {shownSpecials.length > 0 && (
          <CommandGroup>
            {shownSpecials.map((s) => {
              const key = keyOf.get(s.value) ?? '';
              return (
                <CommandItem
                  key={key}
                  value={key}
                  data-checked={value === s.value}
                  onSelect={choose}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{s.label}</span>
                    {s.detail && (
                      <span className="truncate text-xs text-muted-foreground">{s.detail}</span>
                    )}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
        {groups.map((group) => (
          <CommandGroup key={group.id} heading={group.label}>
            {group.entries.map((entry) => {
              const key = keyOf.get(entry.value) ?? '';
              return (
                <CommandItem
                  key={key}
                  value={key}
                  disabled={!!entry.disabled && value !== entry.value}
                  data-checked={value === entry.value}
                  onSelect={choose}
                  className="items-start gap-3"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate">{entry.label}</span>
                      {entry.tier && <TierLabel tier={entry.tier} />}
                    </span>
                    {entry.disabled ? (
                      <span className="text-xs text-muted-foreground">{entry.disabled}</span>
                    ) : entry.detail ? (
                      <span className="truncate text-xs text-muted-foreground">{entry.detail}</span>
                    ) : null}
                    {entry.price.kind === 'paid' && entry.price.cacheRead && !entry.disabled && (
                      <span className="text-xs text-muted-foreground">
                        Cached input {entry.price.cacheRead} per 1M
                      </span>
                    )}
                  </span>
                  <PriceCell entry={entry} />
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
      {measured && <MeasuredAttribution className="border-t border-border px-3 py-1.5" />}
      {footer}
    </Command>
  );
}

function PriceCell({ entry }: { entry: ModelEntry }) {
  const { price } = entry;
  if (entry.group === 'unavailable') return null;
  return (
    <span className="tabular w-[5.5rem] shrink-0 pr-4 text-right text-xs text-muted-foreground">
      {price.kind === 'paid' ? (
        <>
          <span className="block">{price.input} in</span>
          <span className="block">{price.output} out</span>
          <span className="sr-only"> per 1M tokens</span>
        </>
      ) : price.kind === 'unknown' ? (
        'Price unknown'
      ) : (
        'Included'
      )}
    </span>
  );
}
