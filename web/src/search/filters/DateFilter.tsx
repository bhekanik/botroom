import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu';
import { WHEN, WHEN_KEYS } from '../search-params';
import { FilterChip } from './FilterChip';
import { ANY, type FilterProps } from './filter-props';

export function DateFilter({ params, onChange }: FilterProps) {
  return (
    <FilterChip
      label="Date"
      value={params.when ? WHEN[params.when] : null}
      onClear={() => onChange({ when: undefined })}
    >
      <DropdownMenuRadioGroup
        value={params.when ?? ANY}
        onValueChange={(value) => onChange({ when: WHEN_KEYS.find((key) => key === value) })}
      >
        <DropdownMenuRadioItem value={ANY}>Any time</DropdownMenuRadioItem>
        {WHEN_KEYS.map((key) => (
          <DropdownMenuRadioItem key={key} value={key}>
            {WHEN[key]}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterChip>
  );
}
