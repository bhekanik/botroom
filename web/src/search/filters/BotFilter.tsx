import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu';
import { Face, useWorkspace } from '@/workspace-context';
import { FilterChip } from './FilterChip';
import { ANY, type FilterProps } from './filter-props';

export function BotFilter({ params, onChange }: FilterProps) {
  const { state } = useWorkspace();
  const bots = state.bots.filter((bot) => !bot.access?.limited);
  const bot = bots.find((candidate) => candidate.id === params.bot);
  return (
    <FilterChip
      label="Bot"
      value={
        bot ? (
          <>
            <Face botId={bot.id} size={16} decorative className="size-4" />
            {bot.name}
          </>
        ) : null
      }
      onClear={() => onChange({ bot: undefined, artifact: undefined })}
    >
      <DropdownMenuRadioGroup
        value={params.bot ?? ANY}
        onValueChange={(value) => onChange({ bot: value || undefined, artifact: undefined })}
      >
        <DropdownMenuRadioItem value={ANY}>Every bot</DropdownMenuRadioItem>
        {bots.map((candidate) => (
          <DropdownMenuRadioItem key={candidate.id} value={candidate.id}>
            {candidate.name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterChip>
  );
}
