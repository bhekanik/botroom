import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { GROUP_BY, type GroupBy } from './search-params';

const GROUP_LABEL = { bot: 'Bot', kind: 'Kind', date: 'Date' } satisfies Record<GroupBy, string>;

export function GroupByPicker({ by, onPick }: { by: GroupBy; onPick: (by: GroupBy) => void }) {
  return (
    <span className="flex items-center gap-2">
      Group by
      <ToggleGroup
        aria-label="Group by"
        variant="segment"
        size="sm"
        spacing={0.5}
        deselectable={false}
        value={[by]}
        onValueChange={([next]) => {
          const picked = GROUP_BY.find((option) => option === next);
          if (picked) onPick(picked);
        }}
        className="bg-muted p-0.5"
      >
        {GROUP_BY.map((option) => (
          <ToggleGroupItem key={option} value={option}>
            {GROUP_LABEL[option]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </span>
  );
}
