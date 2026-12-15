import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/workspace-context';
import { FilterChip } from './FilterChip';
import { ANY, type FilterProps } from './filter-props';

export function PersonFilter({ params, onChange }: FilterProps) {
  const { state } = useWorkspace();
  if (state.people.length <= 1) return null;
  const person = state.people.find((candidate) => candidate.key === params.person);
  return (
    <FilterChip
      label="Person"
      value={person ? (person.you ? 'You' : person.name) : null}
      onClear={() => onChange({ person: undefined })}
    >
      <DropdownMenuRadioGroup
        value={params.person ?? ANY}
        onValueChange={(value) => onChange({ person: value || undefined })}
      >
        <DropdownMenuRadioItem value={ANY}>Anyone</DropdownMenuRadioItem>
        {state.people.map((candidate) => (
          <DropdownMenuRadioItem key={candidate.key} value={candidate.key}>
            {candidate.you ? 'You' : candidate.name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterChip>
  );
}
