import { WebSearch } from './web-search.ts';
import { LIMITS, UNTRUSTED_NOTE, checkArgs } from './web-search-query.ts';
import type { SearchOutcome, SearchScope, WebSearchInput } from './web-search-query.ts';
import type { HomeFirecrawl } from './home-firecrawl.ts';
import { fenceSafe } from '../trust/index.ts';

export const HOME_SEARCH = 'home_firecrawl';
const FALLS_BACK = new Set(['no_key', 'provider_error', 'over_cap']);
const MAX_RUN_HOME_FAILURES = 2;
const MAX_TRACKED_RUNS = 256;

export class HomeBackedSearch extends WebSearch {
  readonly #home: Pick<HomeFirecrawl, 'search'> | null;
  readonly #runHomeFailures = new Map<string, number>();

  constructor(
    options: ConstructorParameters<typeof WebSearch>[0],
    home: Pick<HomeFirecrawl, 'search'> | null,
  ) {
    super(options);
    this.#home = home;
  }

  #recordRunFailure(runKey: string | null): number {
    if (!runKey) return 0;
    const next = (this.#runHomeFailures.get(runKey) ?? 0) + 1;
    this.#runHomeFailures.delete(runKey);
    this.#runHomeFailures.set(runKey, next);
    if (this.#runHomeFailures.size > MAX_TRACKED_RUNS) {
      const oldest = this.#runHomeFailures.keys().next().value;
      if (oldest !== undefined) this.#runHomeFailures.delete(oldest);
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
    if (runKey && (this.#runHomeFailures.get(runKey) ?? 0) >= MAX_RUN_HOME_FAILURES) {
      return withHomeTried(true);
    }
    const raw = await this.#home.search(checked, scope.signal);
    scope.signal?.throwIfAborted();
    if (!raw) {
      const count = this.#recordRunFailure(runKey);
      return withHomeTried(count >= MAX_RUN_HOME_FAILURES);
    }
    const results = this.listResults(raw, runKey, checked.maxResults);
    if (!results.length) {
      const count = this.#recordRunFailure(runKey);
      return withHomeTried(count >= MAX_RUN_HOME_FAILURES);
    }
    if (runKey) this.#runHomeFailures.delete(runKey);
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
