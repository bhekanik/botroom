import type { DatabaseSync } from 'node:sqlite';
import { PersonalSpendHolds, UNKNOWN_SPEND } from '../spend/index.ts';
import type {
  CostBudgets,
  CostEventInput,
  Costs,
  Micros,
  SpendHoldHandle,
} from '../spend/index.ts';
import { WORKSPACE_OWNER, HOUSEHOLD_OWNER } from '../access/index.ts';
import { Credentials, viaMeta } from '../vault/index.ts';
import type { AccountCredential, ProviderKeys } from '../vault/index.ts';
import { budgetState, OverallLimitError } from '../spend/index.ts';
import { DEFAULT_SEARCH_PROVIDER, searchProvider } from './search-registry.ts';
import type { SearchProvider } from './search-registry.ts';
import { fenceSafe } from '../trust/index.ts';
import { Lru, bounded } from './web-search-cache.ts';
import {
  LIMITS,
  UNTRUSTED_NOTE,
  checkArgs,
  normaliseUrl,
  dedupeUrlKey,
} from './web-search-query.ts';
import type {
  CheckedQuery,
  ProviderResult,
  SearchOutcome,
  SearchResult,
  SearchScope,
  WebSearchInput,
} from './web-search-query.ts';

export { LIMITS, UNTRUSTED_NOTE, checkArgs, formatResult } from './web-search-query.ts';
export type { WebSearchInput, SearchResult, SearchOutcome } from './web-search-query.ts';

type Fetch = typeof globalThis.fetch;
type CallError = {
  status: string;
  reason?: string;
  retryable?: boolean;
  tried?: string[];
  message: string;
};
type CallOutcome =
  | { error: CallError; results?: undefined }
  | { results: ProviderResult[]; error?: undefined };
type SearchCost = Omit<CostEventInput, 'source' | 'currency' | 'meta'> & {
  meta: { depth: string; via?: string };
};
type SearchKeys = Pick<
  ProviderKeys,
  'available' | 'status' | 'set' | 'remove' | 'keyId' | 'get'
> & { db: DatabaseSync };
type SearchCredentials = Pick<Credentials, 'forAccount' | 'shared' | 'owner'>;
type WebSearchOptions = {
  keys: SearchKeys;
  credentials?: SearchCredentials;
  costs?: Pick<Costs, 'summary' | 'viaOwnerTotal' | 'record'> | null;
  budgets?: Pick<CostBudgets, 'track' | 'cap' | 'assertOverall' | 'unknownHolds'> | null;
  periodStart?: () => number;
  fetch?: Fetch;
  now?: () => number;
  endpoints?: Record<string, string>;
  timeoutMs?: number;
  report?: (message: string) => void;
};

const CACHE_MS = 10 * 60_000,
  CACHE_ENTRIES = 200,
  TIMEOUT_MS = 10_000;

export class WebSearchError extends Error {
  declare status: number;
  declare code: string;
  constructor(
    message: string,
    { status = 400, code = 'bad_request' }: { status?: number; code?: string } = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const discard = (response: Response) => response.body?.cancel().catch(() => {});

export class WebSearch {
  declare keys: SearchKeys;
  declare credentials: SearchCredentials;
  declare costs: Pick<Costs, 'summary' | 'viaOwnerTotal' | 'record'> | null;
  declare budgets: Pick<CostBudgets, 'track' | 'cap' | 'assertOverall' | 'unknownHolds'> | null;
  declare periodStart: () => number;
  declare fetchImpl: Fetch;
  declare now: () => number;
  declare endpoints: Record<string, string>;
  declare timeoutMs: number;
  declare report: (message: string) => void;
  declare cache: Lru<ProviderResult[]>;
  declare sources: Map<string, Map<string, string>>;
  declare holds: PersonalSpendHolds;
  declare reserved: Map<string, Micros>;

  constructor(
    {
      keys,
      credentials = new Credentials({ db: keys.db, keys }),
      costs = null,
      budgets = null,
      periodStart = () => 0,
      fetch: fetchImpl = (...args) => globalThis.fetch(...args),
      now = Date.now,
      endpoints = {},
      timeoutMs = TIMEOUT_MS,
      report = () => {},
    }: WebSearchOptions = {} as WebSearchOptions,
  ) {
    Object.assign(this, {
      keys,
      credentials,
      costs,
      budgets,
      periodStart,
      fetchImpl,
      now,
      endpoints: { ...endpoints },
      timeoutMs,
      report,
    });
    this.cache = new Lru(CACHE_ENTRIES, CACHE_MS, now);
    this.sources = new Map();
    this.holds = new PersonalSpendHolds({ now });
    this.reserved = this.holds.reserved;
    budgets?.track(
      'web_search',
      (account) => this.reserved.get(account) ?? 0,
      (account) => this.holds.unknown(account),
    );
  }
  base(spec: SearchProvider) {
    return this.endpoints[spec.id] ?? spec.base;
  }

  view(account: string) {
    const spec = searchProvider(DEFAULT_SEARCH_PROVIDER) as SearchProvider;
    const status = this.keys.status(account, spec.id);
    return {
      unknownHolds: this.holds.unknown(account),
      provider: spec.id,
      label: spec.label,
      storage: this.keys.available,
      allowed: true,
      usingHouseholdKey: this.credentials.forAccount(account, spec.id).owner === HOUSEHOLD_OWNER,
      ...(account === WORKSPACE_OWNER ? { householdCanUse: this.credentials.shared(spec.id) } : {}),
      connected: status.connected,
      readable: status.connected ? status.readable : null,
      last4: status.connected ? status.last4 : null,
      price: spec.price,
      setup: {
        keysUrl: spec.setup.keysUrl,
        linkLabel: spec.setup.linkLabel,
        steps: [...spec.setup.steps],
        cost: spec.setup.cost,
      },
      budget: this.capState(account),
    };
  }
  hasKey(account: string) {
    return !!this.credentials.forAccount(account, DEFAULT_SEARCH_PROVIDER).credential;
  }
  async addKey(account: string, provider: unknown, key: unknown) {
    const spec = searchProvider(provider);
    if (!spec) throw new WebSearchError('Unknown search provider.');
    if (!this.keys.available)
      throw new WebSearchError(
        'Key storage needs the server secret (BETTER_AUTH_SECRET). Ask whoever runs Botroom.',
        { status: 503, code: 'no_storage' },
      );
    const value = typeof key === 'string' ? key.trim() : '';
    if (!spec.keyPattern.test(value))
      throw new WebSearchError(
        `That doesn’t look like a ${spec.label} key. It starts with tvly-.`,
        { code: 'bad_key' },
      );
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base(spec)}/usage`, {
        headers: { authorization: `Bearer ${value}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new WebSearchError(
        `Couldn’t reach ${spec.label} to check the key. Nothing was saved. Try again.`,
        { status: 502, code: 'provider_unreachable' },
      );
    }
    await discard(response);
    if (response.status === 401 || response.status === 403)
      throw new WebSearchError(`${spec.label} didn’t accept that key. Check it and try again.`, {
        code: 'bad_key',
      });
    if (!response.ok)
      throw new WebSearchError(
        `Couldn’t check the key with ${spec.label}. Nothing was saved. Try again.`,
        { status: 502, code: 'provider_unreachable' },
      );
    this.keys.set(account, spec.id, value);
    this.cache.drop(`${account}\0${spec.id}\0`);
    return this.view(account);
  }
  removeKey(account: string, provider: unknown) {
    const spec = searchProvider(provider);
    if (!spec) throw new WebSearchError('Unknown search provider.');
    this.keys.remove(account, spec.id);
    this.cache.drop(`${account}\0${spec.id}\0`);
    return this.view(account);
  }

  capState(account: string) {
    const capMicros = this.budgets?.cap(account, 'web_search') ?? null;
    const from = this.periodStart(),
      to = this.now() + 1;
    const spentMicros = this.costs
      ? this.costs.summary({ account, from, to, source: 'web_search' }).amountMicros +
        (account === this.credentials.owner
          ? this.costs.viaOwnerTotal({ from, to, source: 'web_search' })
          : 0)
      : 0;
    return { capMicros, spentMicros, state: budgetState(spentMicros, capMicros) };
  }
  reserve(account: string, micros: Micros) {
    return this.reserveFor(account, null, micros);
  }

  reserveFor(
    account: string,
    via: AccountCredential['owner'] | null,
    micros: Micros,
  ): SpendHoldHandle | null {
    const holder = via === HOUSEHOLD_OWNER ? this.credentials.owner : account;
    for (const who of new Set([account, holder])) {
      const { capMicros, spentMicros } = this.capState(who);
      if (capMicros !== null && spentMicros + (this.reserved.get(who) ?? 0) + micros > capMicros)
        return null;
      this.budgets?.assertOverall(who, micros);
    }
    return this.holds.reserve({
      account,
      holder,
      amountMicros: micros,
      resource: DEFAULT_SEARCH_PROVIDER,
    });
  }

  async search(
    account: string,
    args: WebSearchInput | null | undefined,
    { runId = null, rootRunId = null, botId = null, chatId = null, signal }: SearchScope = {},
  ): Promise<SearchOutcome> {
    signal?.throwIfAborted();
    const spec = searchProvider(DEFAULT_SEARCH_PROVIDER) as SearchProvider;
    const checked = checkArgs(args);
    const query = typeof args?.query === 'string' ? fenceSafe(args.query, LIMITS.queryChars) : '';
    if (checked.problem)
      return { status: 'refused', query, reason: 'bad_arguments', message: checked.problem };
    const base = { query: fenceSafe(checked.query, LIMITS.queryChars), provider: spec.id };
    let key: string | null | undefined;
    const { credential, owner: via } = this.credentials.forAccount(account, spec.id);
    try {
      key = credential?.get() ?? null;
    } catch {
      key = undefined;
    }
    if (key === undefined)
      return {
        ...base,
        status: 'no_key',
        reason: 'unreadable',
        message: `The saved ${spec.label} key can’t be read. The person can remove it and add it again in Settings → Tools → Web search.`,
      };
    if (!key)
      return {
        ...base,
        status: 'no_key',
        message: `Web search isn’t set up. The person can add a ${spec.label} key in Settings → Tools → Web search (1,000 free searches a month). Check relevant saved evidence or known primary pages with web_read. Use your own browser to visit public HTTPS sites directly. Respect the same spending limits on every route. If current facts remain unverified, say so.`,
      };

    signal?.throwIfAborted();
    const cacheKey = `${account}\0${spec.id}\0${JSON.stringify([checked.query.toLowerCase(), checked.freshness, checked.site, checked.maxResults])}`;
    const cached = this.cache.get(cacheKey);
    let raw: ProviderResult[];
    if (cached) {
      raw = cached;
    } else {
      let hold: SpendHoldHandle | null;
      try {
        hold = this.reserveFor(account, via, spec.microsPerQuery);
      } catch (error) {
        if (!(error instanceof OverallLimitError)) throw error;
        const unknown =
          via === HOUSEHOLD_OWNER &&
          [account, this.credentials.owner].some((who) => this.budgets!.unknownHolds(who).length);
        const message =
          via === HOUSEHOLD_OWNER
            ? `The shared search key has reached an overall monthly limit. Check your limit in Settings → Usage & limits, or ask the owner to check theirs.${unknown ? ` ${UNKNOWN_SPEND}` : ''}`
            : error.message;
        return {
          ...base,
          status: 'over_cap',
          reason: 'overall',
          message: `Didn’t search: ${message} Check relevant saved evidence or known primary pages with web_read. Use your own browser to visit public HTTPS sites directly. Respect the same spending limits on every route. If current facts remain unverified, say so.`,
        };
      }
      if (!hold) {
        const holder = via === HOUSEHOLD_OWNER ? this.credentials.owner : account;
        const uncertainty =
          this.holds.unknown(holder).length || this.holds.unknown(account).length
            ? ` ${UNKNOWN_SPEND}`
            : '';
        return {
          ...base,
          status: 'over_cap',
          reason: 'budget',
          message: `Didn’t search: this month’s web search budget is used. The person can raise it in Settings › Usage & limits.${uncertainty}`,
        };
      }
      try {
        const outcome = await this.call(spec, key, checked, hold, signal);
        if (outcome.error) {
          signal?.throwIfAborted();
          return { ...base, ...outcome.error };
        }
        raw = outcome.results;
        hold.finish({
          complete: true,
          record: () =>
            this.record({
              account,
              botId,
              chatId,
              runId,
              kind: 'search',
              resource: spec.id,
              quantity: { searches: 1, credits: 1 },
              amountMicros: spec.microsPerQuery,
              pricing: 'metered',
              meta: { depth: 'basic', ...viaMeta(via) },
            }),
        });
        signal?.throwIfAborted();
        this.cache.set(cacheKey, raw);
      } finally {
        hold.finish();
      }
    }
    const results = this.listResults(raw, rootRunId ?? runId, checked.maxResults);
    if (!results.length)
      return {
        ...base,
        status: 'no_results',
        cached: !!cached,
        message: 'No results. Try different words, or drop freshness or site.',
      };
    return { ...base, status: 'ok', cached: !!cached, results, note: UNTRUSTED_NOTE };
  }

  async call(
    spec: SearchProvider,
    key: string,
    { query, freshness, site, maxResults }: CheckedQuery,
    hold: SpendHoldHandle,
    signal?: AbortSignal,
  ): Promise<CallOutcome> {
    const body = {
      query,
      search_depth: 'basic',
      max_results: maxResults,
      include_answer: false,
      include_raw_content: false,
      include_images: false,
      include_published_date: true,
      ...(freshness ? { time_range: freshness } : {}),
      ...(site ? { include_domains: [site] } : {}),
    };
    const retryable = (message: string) => ({
      error: { status: 'provider_error', retryable: true, tried: [spec.id], message },
    });
    let response: Response;
    try {
      response = await hold.fetch(this.fetchImpl)(`${this.base(spec)}/search`, {
        method: 'POST',
        redirect: 'manual',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.any([
          AbortSignal.timeout(this.timeoutMs),
          ...([signal].filter(Boolean) as AbortSignal[]),
        ]),
      });
    } catch (error) {
      signal?.throwIfAborted();
      return retryable(
        (error as { name?: unknown } | null)?.name === 'TimeoutError'
          ? `${spec.label} didn’t answer within ${Math.round(this.timeoutMs / 1000)} s.`
          : `Couldn’t reach ${spec.label}.`,
      );
    }
    if (response.status === 401 || response.status === 403) {
      await discard(response);
      return {
        error: {
          status: 'no_key',
          reason: 'rejected',
          message: `${spec.label} didn’t accept the saved key. The person can replace it in Settings → Tools → Web search.`,
        },
      };
    }
    if (response.status === 432 || response.status === 433) {
      await discard(response);
      return {
        error: {
          status: 'provider_error',
          retryable: false,
          tried: [spec.id],
          message: `The ${spec.label} account’s search allowance is used up for now.`,
        },
      };
    }
    if (response.status === 429) {
      await discard(response);
      return retryable(`${spec.label} is rate limiting searches. Try again shortly.`);
    }
    if (!response.ok) {
      await discard(response);
      return retryable(`${spec.label} answered with an error (${response.status}).`);
    }
    let json: { results?: unknown } | null | undefined;
    try {
      json = await response.json();
    } catch {
      signal?.throwIfAborted();
      return retryable(`${spec.label} sent an answer Botroom couldn’t read.`);
    }
    return { results: Array.isArray(json?.results) ? json.results : [] };
  }

  listResults(raw: ProviderResult[], scope: string | null, max: number): SearchResult[] {
    const ids: Map<string, string> = scope
      ? bounded(this.sources, scope, () => new Map())
      : new Map();
    const seen = new Set(),
      out: SearchResult[] = [];
    for (const item of raw) {
      if (out.length >= max) break;
      if (!item || typeof item !== 'object') continue;
      const url = normaliseUrl(item.url);
      if (!url) continue;
      const key = dedupeUrlKey(url);
      if (seen.has(key)) continue;
      seen.add(key);
      const domain = new URL(url).hostname.replace(/^www\./, '');
      const published =
        typeof item.published_date === 'string' && !Number.isNaN(Date.parse(item.published_date))
          ? new Date(item.published_date).toISOString().slice(0, 10)
          : null;
      const result = {
        id: ids.get(key) ?? `S${ids.size + 1}`,
        title:
          (typeof item.title === 'string' && fenceSafe(item.title, LIMITS.titleChars)) || domain,
        url,
        domain,
        published,
        snippet:
          typeof item.content === 'string' ? fenceSafe(item.content, LIMITS.snippetChars) : '',
      };
      if (JSON.stringify(result).length > LIMITS.resultBytes) {
        result.snippet = '';
        if (JSON.stringify(result).length > LIMITS.resultBytes) continue;
      }
      ids.set(key, result.id);
      out.push(result);
    }
    return out;
  }

  record(event: SearchCost) {
    try {
      if (!this.costs) return false;
      this.costs.record({ source: 'web_search', currency: 'USD', ...event });
      return true;
    } catch {
      this.report('A web search usage record could not be saved.');
    }
  }
}
