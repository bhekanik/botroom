import { useQuery } from '@tanstack/react-query';
import {
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu';
import { readLibrary } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { FilterChip } from './FilterChip';
import { ANY, type FilterProps } from './filter-props';

export function ArtifactFilter({ params, onChange }: FilterProps) {
  const { state } = useWorkspace();
  const bot = state.bots.find(
    (candidate) => candidate.id === params.bot && !candidate.access?.limited,
  );
  const artifacts = useQuery({
    queryKey: ['search-artifacts', params.bot],
    enabled: !!params.bot,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => readLibrary(params.bot!, signal).then((r) => r.artifacts),
  });
  const artifact = artifacts.data?.find((candidate) => candidate.id === params.artifact);
  return (
    <FilterChip
      label="Artifact"
      value={params.artifact ? (artifact?.name ?? 'One artifact') : null}
      disabled={!params.bot && !params.artifact}
      onClear={() => onChange({ artifact: undefined })}
    >
      <DropdownMenuGroup>
        <DropdownMenuLabel>
          {artifacts.isPending
            ? 'Loading…'
            : artifacts.data?.length
              ? `Made by ${bot?.name ?? 'this bot'}`
              : `${bot?.name ?? 'This bot'} has made no artifacts`}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={params.artifact ?? ANY}
          onValueChange={(value) => onChange({ artifact: value || undefined })}
        >
          {artifacts.data?.map((candidate) => (
            <DropdownMenuRadioItem key={candidate.id} value={candidate.id}>
              {candidate.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    </FilterChip>
  );
}
