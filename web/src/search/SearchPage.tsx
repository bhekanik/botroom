import { useMemo } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { SearchField } from './SearchField';
import { SearchFilters } from './SearchFilters';
import { SearchHeader } from './SearchHeader';
import { SearchOutcome } from './SearchOutcome';
import { filtersOf, type SearchPageParams } from './search-params';
import { useQueryInUrl } from './use-query-in-url';
import { useSearchResults } from './use-search';
import { useSearchSession } from './use-search-session';

export function SearchPage() {
  const params = useSearch({ from: '/search', shouldThrow: false });
  return params ? <SearchPageBody params={params} /> : null;
}

function SearchPageBody({ params }: { params: SearchPageParams }) {
  const navigate = useNavigate();
  const query = useQueryInUrl(params.q ?? '');
  const filters = useMemo(() => filtersOf(params), [params]);
  const search = useSearchResults(query.typed, filters);
  const session = useSearchSession(search.active);
  const change = (next: Partial<SearchPageParams>) =>
    void navigate({ to: '/search', search: (prev) => ({ ...prev, ...next }) });

  return (
    <section aria-labelledby="search-heading" className="flex h-full min-h-0 flex-col">
      <SearchHeader />
      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5 px-4 pt-2 pb-12 sm:px-6">
          <SearchField value={query.typed} onType={query.type} onClear={query.clear} />
          <SearchFilters params={params} onChange={change} />
          <SearchOutcome search={search} params={params} session={session} onChange={change} />
        </div>
      </div>
    </section>
  );
}
