import { DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu';
import { KIND_FILTERS } from '../kinds';
import { FilterChip } from './FilterChip';
import type { FilterProps } from './filter-props';

export function KindFilter({ params, onChange }: FilterProps) {
  const kinds = new Set((params.kind ?? '').split(',').filter(Boolean));
  const chosen = KIND_FILTERS.filter((filter) => kinds.has(filter.id));
  const toggle = (id: string, on: boolean) => {
    const next = new Set(kinds);
    if (on) next.add(id);
    else next.delete(id);
    onChange({
      kind:
        KIND_FILTERS.filter((filter) => next.has(filter.id))
          .map((filter) => filter.id)
          .join(',') || undefined,
    });
  };
  return (
    <FilterChip
      label="Kind"
      value={
        chosen.length ? (chosen.length === 1 ? chosen[0]!.label : `${chosen.length} kinds`) : null
      }
      onClear={() => onChange({ kind: undefined })}
    >
      {KIND_FILTERS.map((filter) => (
        <DropdownMenuCheckboxItem
          key={filter.id}
          checked={kinds.has(filter.id)}
          closeOnClick={false}
          onCheckedChange={(on) => toggle(filter.id, on)}
        >
          {filter.label}
        </DropdownMenuCheckboxItem>
      ))}
    </FilterChip>
  );
}
