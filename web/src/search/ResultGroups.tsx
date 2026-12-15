import { useMemo } from 'react';
import { Face } from '@/workspace-context';
import { ResultLink } from './ResultLink';
import type { SearchResult } from './search-api';
import { groupResults, type GroupBy } from './search-params';

export function ResultGroups({
  results,
  by,
  zone,
  terms,
  session,
  waiting,
}: {
  results: SearchResult[] | null;
  by: GroupBy;
  zone: string;
  terms: readonly string[];
  session: string;
  waiting: boolean;
}) {
  const groups = useMemo(() => groupResults(results ?? [], by, zone), [results, by, zone]);
  return (
    <div aria-busy={waiting} className="flex flex-col gap-6">
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`group-${group.key}`} className="flex flex-col">
          <h2
            id={`group-${group.key}`}
            className="flex items-center gap-2 px-2 pb-1 text-sm font-medium"
          >
            {group.botId && <Face botId={group.botId} size={20} decorative className="size-5" />}
            {group.label}
            <span className="tabular text-xs font-normal text-muted-foreground">
              {group.results.length}
            </span>
          </h2>
          <ul className="flex flex-col">
            {group.results.map((result) => (
              <li key={result.citation} className="border-b border-border/60 last:border-b-0">
                <ResultLink
                  result={result}
                  terms={terms}
                  zone={zone}
                  showBot={by !== 'bot'}
                  session={session}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
