import { Face, useWorkspace } from '@/workspace-context';
import type { SearchPageParams } from './search-params';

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
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      {bot && <Face botId={bot.id} size={96} decorative className="size-24" />}
      <p className="text-lg font-semibold">
        {bot ? 'Nothing matches that in this bot' : 'Nothing matches that'}
      </p>
      <p className="max-w-[44ch] text-sm text-muted-foreground">
        {bot
          ? `${bot.name} has nothing with those words. Another bot might.`
          : hasFilter
            ? 'Try fewer filters, or other words.'
            : 'Try other words.'}
      </p>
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
    </div>
  );
}

function Widen({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-9 rounded-[10px] border border-border px-4 text-base hover:bg-accent"
    >
      {label}
    </button>
  );
}
