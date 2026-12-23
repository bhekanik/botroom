import { useMemo, useRef, useState, type ReactNode } from 'react';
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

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
    <Command
      filter={false}
      query={query}
      onQueryChange={setQuery}
      className="max-h-[min(70vh,520px)]"
    >
      {note && <p className="px-3 pt-2 text-xs text-muted-foreground">{note}</p>}
      <CommandInput
        ref={input}
        autoFocus
        placeholder="Search models"
        aria-label={`Search ${label.toLowerCase()}`}
      />
      <ToggleGroup
        aria-label="Sort models"
        variant="pill"
        size="sm"
        spacing={1}
        deselectable={false}
        value={[activeSort]}
        onValueChange={([next]) => {
          const picked = sorts.find((s) => s.id === next);
          if (!picked) return;
          setSort(picked.id);
          input.current?.focus();
        }}
        className="scroll-quiet w-full overflow-x-auto px-2 pt-2 pb-1"
      >
        {sorts.map((s) => (
          <ToggleGroupItem
            key={s.id}
            value={s.id}
            className="h-6 min-w-0 border-transparent px-2 text-xs"
          >
            {s.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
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
                  onSelect={() => choose(key)}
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
                  onSelect={() => choose(key)}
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
