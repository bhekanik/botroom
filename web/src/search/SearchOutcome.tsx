import { useWorkspace } from '@/workspace-context';
import { GroupByPicker } from './GroupByPicker';
import { Invitation } from './Invitation';
import { NoResults } from './NoResults';
import { ResultGroups } from './ResultGroups';
import type { SearchResult } from './search-api';
import type { SearchPageParams } from './search-params';
import type { useSearchResults } from './use-search';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription } from '@/components/ui/empty';

type Search = ReturnType<typeof useSearchResults>;

type Shown = {
  search: Search;
  params: SearchPageParams;
  session: string;
  onChange: (next: Partial<SearchPageParams>) => void;
};

export function SearchOutcome(props: Shown) {
  const { search } = props;
  if (!search.active) return <Invitation />;
  if (search.rebuilding)
    return (
      <p role="status" className="py-16 text-center text-sm text-muted-foreground">
        Search is unavailable for a moment; the index is rebuilding.
      </p>
    );
  if (search.failed) return <Failed onRetry={search.retry} />;
  return <Matches {...props} />;
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <Empty role="alert" className="gap-3 py-16 px-0">
      <EmptyDescription>Search didn’t load.</EmptyDescription>
      <Button onClick={onRetry} variant="outline" size="lg" className="text-base">
        Try again
      </Button>
    </Empty>
  );
}

function summaryOf(results: readonly SearchResult[]): string {
  const bots = new Set(results.map((result) => result.botId)).size;
  const count = results.length === 20 ? '20 or more' : results.length;
  const noun = results.length === 1 ? 'match' : 'matches';
  return `${count} ${noun}${bots > 1 ? ` in ${bots} bots` : ''}`;
}

function Matches({ search, params, session, onChange }: Shown) {
  const { state } = useWorkspace();
  const by = params.by ?? 'bot';
  const results = search.results ?? [];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span role="status">{search.waiting ? 'Searching…' : summaryOf(results)}</span>
        {results.length > 1 && (
          <GroupByPicker
            by={by}
            onPick={(option) => onChange({ by: option === 'bot' ? undefined : option })}
          />
        )}
      </div>
      {!results.length && !search.waiting ? (
        <NoResults params={params} onChange={onChange} />
      ) : (
        <ResultGroups
          results={search.results}
          by={by}
          zone={state.settings.timezone ?? 'UTC'}
          terms={search.terms}
          session={session}
          waiting={search.waiting}
        />
      )}
    </>
  );
}
