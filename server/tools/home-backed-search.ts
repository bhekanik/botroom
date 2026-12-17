import { WebSearch } from './web-search.ts';
import { LIMITS, UNTRUSTED_NOTE, checkArgs } from './web-search-query.ts';
import type { SearchOutcome, SearchScope, WebSearchInput } from './web-search-query.ts';
import type { HomeFirecrawl } from './home-firecrawl.ts';
import { fenceSafe } from '../trust/index.ts';

export const HOME_SEARCH = 'home_firecrawl';
const FALLS_BACK = new Set(['no_key', 'provider_error', 'over_cap']);
const MAX_RUN_HOME_FAILURES = 2;
const MAX_RUN_HOME_EMPTY = 3;
const MAX_TRACKED_RUNS = 256;

export class HomeBackedSearch extends WebSearch {
  readonly #home: Pick<HomeFirecrawl, 'search'> | null;
  readonly #runHomeFailures = new Map<string, number>();
  readonly #runHomeEmpty = new Map<string, number>();

  constructor(
    options: ConstructorParameters<typeof WebSearch>[0],
    home: Pick<HomeFirecrawl, 'search'> | null,
  ) {
    super(options);
    this.#home = home;
  }

  #recordRunCount(map: Map<string, number>, runKey: string | null): number {
    if (!runKey) return 0;
    const next = (map.get(runKey) ?? 0) + 1;
    map.delete(runKey);
    map.set(runKey, next);
    if (map.size > MAX_TRACKED_RUNS) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    return next;
  }

  override async search(
    account: string,
    args: WebSearchInput | null | undefined,
    scope: SearchScope = {},
  ): Promise<SearchOutcome> {
    const first = await super.search(account, args, scope);
    if (!this.#home || !FALLS_BACK.has(String(first.status))) return first;
    const checked = checkArgs(args);
    if (checked.problem) return first;
    const runKey = scope.rootRunId ?? scope.runId ?? null;
    const withHomeTried = (exhausted: boolean): SearchOutcome => {
      const tried = Array.isArray(first.tried)
        ? [...new Set([...first.tried.map(String), HOME_SEARCH])]
        : [HOME_SEARCH];
      const baseMessage = typeof first.message === 'string' ? first.message.trim() : '';
      return {
        ...first,
        tried,
        ...(exhausted ? { retryable: false } : {}),
        message: exhausted
          ? `${baseMessage ? `${baseMessage} ` : ''}Home search fallback failed repeatedly in this turn. Stop calling web_search and use web_read directly on known official URLs or your own computer browser instead.`
          : `${baseMessage ? `${baseMessage} ` : ''}Home search fallback also failed or returned no results.`,
      };
    };
    const emptyOutcome = (exhausted: boolean): SearchOutcome => ({
      status: 'no_results',
      query: fenceSafe(checked.query, LIMITS.queryChars),
      provider: HOME_SEARCH,
      cached: false,
      results: [],
      note: UNTRUSTED_NOTE,
      ...(exhausted ? { retryable: false } : {}),
      message: exhausted
        ? 'Home search returned no results for three queries in a row. Stop calling web_search and use web_read directly on known official URLs or your own computer browser instead.'
        : 'No results matched that query on the home search engine. Try broader keywords without site: filters, or read a known official URL with web_read.',
    });
    if (runKey && (this.#runHomeFailures.get(runKey) ?? 0) >= MAX_RUN_HOME_FAILURES) {
      return withHomeTried(true);
    }
    if (runKey && (this.#runHomeEmpty.get(runKey) ?? 0) >= MAX_RUN_HOME_EMPTY) {
      return emptyOutcome(true);
    }
    const raw = await this.#home.search(checked, scope.signal);
    scope.signal?.throwIfAborted();
    if (!raw) {
      const count = this.#recordRunCount(this.#runHomeFailures, runKey);
      return withHomeTried(count >= MAX_RUN_HOME_FAILURES);
    }
    const results = this.listResults(raw, runKey, checked.maxResults);
    if (runKey) this.#runHomeFailures.delete(runKey);
    if (!results.length) {
      const emptyCount = this.#recordRunCount(this.#runHomeEmpty, runKey);
      return emptyOutcome(emptyCount >= MAX_RUN_HOME_EMPTY);
    }
    if (runKey) this.#runHomeEmpty.delete(runKey);
    return {
      status: 'ok',
      query: fenceSafe(checked.query, LIMITS.queryChars),
      provider: HOME_SEARCH,
      cached: false,
      results,
      note: UNTRUSTED_NOTE,
      message: [
        `Tavily could not search: ${String(first.message ?? first.status)} These results are from the home search engine.`,
        ...(checked.freshness ? ['It does not filter by date, so check each date.'] : []),
      ].join(' '),
    };
  }
}
