import { Face, useWorkspace } from '@/workspace-context';
import type { SearchPageParams } from './search-params';
import { Button } from '@/components/ui/button';
import { Empty, EmptyTitle, EmptyDescription } from '@/components/ui/empty';

const FILTER_KEYS = ['kind', 'bot', 'person', 'artifact', 'when'] as const;

export function NoResults({
  params,
  onChange,
}: {
  params: SearchPageParams;
  onChange: (next: Partial<SearchPageParams>) => void;
}) {
  const { state } = useWorkspace();
  const bot = state.bots.find((candidate) => candidate.id === params.bot);
  const hasFilter = FILTER_KEYS.some((key) => params[key]);
  return (
    <Empty className="gap-3 py-16 px-0">
      {bot && <Face botId={bot.id} size={96} decorative className="size-24" />}
      <EmptyTitle className="text-lg font-semibold">
        {bot ? 'Nothing matches that in this bot' : 'Nothing matches that'}
      </EmptyTitle>
      <EmptyDescription className="max-w-[44ch]">
        {bot
          ? `${bot.name} has nothing with those words. Another bot might.`
          : hasFilter
            ? 'Try fewer filters, or other words.'
            : 'Try other words.'}
      </EmptyDescription>
      {bot ? (
        <Widen
          label="Search every bot"
          onClick={() => onChange({ bot: undefined, artifact: undefined })}
        />
      ) : hasFilter ? (
        <Widen
          label="Clear filters"
          onClick={() =>
            onChange({
              kind: undefined,
              bot: undefined,
              person: undefined,
              artifact: undefined,
              when: undefined,
            })
          }
        />
      ) : null}
    </Empty>
  );
}

function Widen({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button onClick={onClick} variant="outline" size="lg" className="text-base">
      {label}
    </Button>
  );
}
