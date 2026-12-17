import { Lru } from './web-search-cache.ts';
import type { CheckedQuery, ProviderResult } from './web-search-query.ts';

type Fetch = typeof globalThis.fetch;

export const EXA_SEARCH = 'exa';
export const EXA_API_BASE = 'https://api.exa.ai';

export const EXA_SEARCH_LIMITS = Object.freeze({
  timeoutMs: 12_000,
  responseBytes: 4 * 1024 * 1024,
  cacheMs: 10 * 60_000,
  cacheEntries: 200,
  highlightChars: 400,
});

export type ExaSearchOptions = {
  apiKey: string;
  base?: string;
  fetch?: Fetch;
  now?: () => number;
  timeoutMs?: number;
  maxBytes?: number;
};

const FRESHNESS_DAYS: Readonly<Record<string, number>> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

function startDateForFreshness(freshness: string | null, nowMs: number): string | null {
  if (!freshness) return null;
  const days = FRESHNESS_DAYS[freshness];
  if (!days) return null;
  return new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
}

function snippetOf(item: Record<string, unknown>): string {
  if (Array.isArray(item.highlights)) {
    const joined = item.highlights
      .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      .map((h) => h.replace(/\s+/g, ' ').trim())
      .join(' ... ');
    if (joined) return joined;
  }
  if (typeof item.summary === 'string' && item.summary.trim()) {
    return item.summary.replace(/\s+/g, ' ').trim();
  }
  if (typeof item.text === 'string' && item.text.trim()) {
    return item.text.replace(/\s+/g, ' ').trim();
  }
  return '';
}

export class ExaSearch {
  readonly #apiKey: string;
  readonly #base: string;
  readonly #fetch: Fetch;
  readonly #now: () => number;
  readonly #timeoutMs: number;
  readonly #maxBytes: number;
  readonly #cache: Lru<ProviderResult[]>;

  constructor({
    apiKey,
    base = EXA_API_BASE,
    fetch = (...args) => globalThis.fetch(...args),
    now = Date.now,
    timeoutMs = EXA_SEARCH_LIMITS.timeoutMs,
    maxBytes = EXA_SEARCH_LIMITS.responseBytes,
  }: ExaSearchOptions) {
    this.#apiKey = apiKey;
    this.#base = base.replace(/\/+$/, '');
    this.#fetch = fetch;
    this.#now = now;
    this.#timeoutMs = timeoutMs;
    this.#maxBytes = maxBytes;
    this.#cache = new Lru(EXA_SEARCH_LIMITS.cacheEntries, EXA_SEARCH_LIMITS.cacheMs, now);
  }

  async search(checked: CheckedQuery, signal?: AbortSignal): Promise<ProviderResult[] | null> {
    signal?.throwIfAborted();
    const cacheKey = JSON.stringify([
      checked.query.toLowerCase(),
      checked.freshness,
      checked.site,
      checked.maxResults,
    ]);
    const cached = this.#cache.get(cacheKey);
    if (cached) return cached;

    const startPublishedDate = startDateForFreshness(checked.freshness, this.#now());
    const body = {
      query: checked.query,
      numResults: checked.maxResults,
      contents: {
        highlights: { maxCharacters: EXA_SEARCH_LIMITS.highlightChars },
      },
      ...(checked.site ? { includeDomains: [checked.site] } : {}),
      ...(startPublishedDate ? { startPublishedDate } : {}),
    };

    let response: Response;
    try {
      response = await this.#fetch(`${this.#base}/search`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'x-api-key': this.#apiKey,
          'content-type': 'application/json',
          'user-agent': 'botroom/1.0',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.any([
          AbortSignal.timeout(this.#timeoutMs),
          ...(signal ? [signal] : []),
        ]),
      });
    } catch {
      signal?.throwIfAborted();
      return null;
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      return null;
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > this.#maxBytes) return null;
        chunks.push(chunk);
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        results?: unknown;
      } | null;
      const items = Array.isArray(parsed?.results) ? parsed.results : [];
      const mapped: ProviderResult[] = items
        .filter(
          (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
        )
        .map((item) => ({
          url: item.url,
          title: item.title,
          published_date: item.publishedDate,
          content: snippetOf(item),
        }));
      this.#cache.set(cacheKey, mapped);
      return mapped;
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  }
}

export function exaSearchFromEnv(
  apiKey: string | undefined = process.env.BOTROOM_EXA_API_KEY,
  options: Omit<ExaSearchOptions, 'apiKey'> = {},
): ExaSearch | null {
  const trimmed = apiKey?.trim();
  if (!trimmed) return null;
  return new ExaSearch({ apiKey: trimmed, ...options });
}
