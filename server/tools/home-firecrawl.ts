import { isHomeHost } from './web-read.ts';
import type { ProviderResult } from './web-search-query.ts';

type Fetch = typeof globalThis.fetch;
type HomeFirecrawlOptions = {
  base?: string | null;
  fetch?: Fetch;
  readTimeoutMs?: number;
  searchTimeoutMs?: number;
  maxBytes?: number;
  maxConcurrentSearches?: number;
};
export type RenderedPage = {
  status: number;
  contentType: string;
  body: string;
  markdown?: string;
  links?: string[];
  title?: string | null;
};

export const HOME_FIRECRAWL_LIMITS = Object.freeze({
  readTimeoutMs: 45_000,
  searchTimeoutMs: 20_000,
  responseBytes: 8 * 1024 * 1024,
  maxConcurrentSearches: 2,
});

export function homeFirecrawlBase(raw: string | undefined = process.env.BOTROOM_FIRECRAWL_URL) {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(
      'BOTROOM_FIRECRAWL_URL must be an https address, or an http address for a loopback, LAN, or Tailscale host.',
    );
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw new Error('BOTROOM_FIRECRAWL_URL must be an origin with no path, query, or credentials.');
  if (url.protocol === 'http:' && !isHomeHost(url.hostname))
    throw new Error(
      'BOTROOM_FIRECRAWL_URL must use https for public hosts. Plain http is only allowed for loopback, LAN, or Tailscale hosts.',
    );
  return url.origin;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

type PostOutcome = {
  json: Record<string, unknown> | null;
  upstreamError: boolean;
  endpointMissing?: boolean;
};

function relaxSiteQuery(query: string): string | null {
  if (!/\bsite:[a-z0-9.-]+\b/i.test(query)) return null;
  return query
    .replace(/\bsite:([a-z0-9.-]+)\b/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export class HomeFirecrawl {
  readonly #base: string;
  readonly #fetch: Fetch;
  readonly #readTimeoutMs: number;
  readonly #searchTimeoutMs: number;
  readonly #maxBytes: number;
  readonly #maxConcurrentSearches: number;
  #activeSearches = 0;
  #v1SearchMissing = false;
  readonly #searchWaiters: Array<() => void> = [];

  constructor({
    base,
    fetch = (...args) => globalThis.fetch(...args),
    readTimeoutMs = HOME_FIRECRAWL_LIMITS.readTimeoutMs,
    searchTimeoutMs = HOME_FIRECRAWL_LIMITS.searchTimeoutMs,
    maxBytes = HOME_FIRECRAWL_LIMITS.responseBytes,
    maxConcurrentSearches = HOME_FIRECRAWL_LIMITS.maxConcurrentSearches,
  }: HomeFirecrawlOptions & { base: string }) {
    this.#base = base;
    this.#fetch = fetch;
    this.#readTimeoutMs = readTimeoutMs;
    this.#searchTimeoutMs = searchTimeoutMs;
    this.#maxBytes = maxBytes;
    this.#maxConcurrentSearches = Math.max(1, maxConcurrentSearches);
  }

  async #acquireSearchSlot(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.#activeSearches < this.#maxConcurrentSearches) {
      this.#activeSearches += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onWake = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const index = this.#searchWaiters.indexOf(onWake);
        if (index !== -1) this.#searchWaiters.splice(index, 1);
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      this.#searchWaiters.push(onWake);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    signal?.throwIfAborted();
  }

  #releaseSearchSlot(): void {
    const next = this.#searchWaiters.shift();
    if (next) {
      next();
      return;
    }
    this.#activeSearches = Math.max(0, this.#activeSearches - 1);
  }

  async #postDetailed(
    path: string,
    body: unknown,
    timeoutMs: number,
    signal?: AbortSignal,
    retries = 1,
  ): Promise<PostOutcome> {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await this.#fetch(`${this.#base}${path}`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
        });
        if (!response.ok || !response.body) {
          await response.body?.cancel().catch(() => {});
          const endpointMissing =
            response.status === 404 || response.status === 405 || response.status === 410;
          if (attempt < retries && response.status >= 500) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          return { json: null, upstreamError: !endpointMissing, endpointMissing };
        }
        const chunks: Uint8Array[] = [];
        let total = 0;
        for await (const chunk of response.body) {
          total += chunk.length;
          if (total > this.#maxBytes) return { json: null, upstreamError: false };
          chunks.push(chunk);
        }
        const json = record(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        if (json.success === true) return { json, upstreamError: false };
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        return { json: null, upstreamError: true };
      } catch {
        signal?.throwIfAborted();
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        return { json: null, upstreamError: true };
      }
    }
    return { json: null, upstreamError: false };
  }

  async #post(path: string, body: unknown, timeoutMs: number, signal?: AbortSignal) {
    return (await this.#postDetailed(path, body, timeoutMs, signal, 1)).json;
  }

  async render(url: string, signal?: AbortSignal): Promise<RenderedPage | null> {
    const json = await this.#post(
      '/v2/scrape',
      {
        url,
        formats: ['markdown', 'rawHtml'],
        maxAge: 0,
        storeInCache: false,
        timeout: Math.max(1000, this.#readTimeoutMs - 5000),
      },
      this.#readTimeoutMs,
      signal,
    );
    const data = record(json?.data);
    const metadata = record(data.metadata);
    const markdown =
      typeof data.markdown === 'string' && data.markdown.trim() ? data.markdown : undefined;
    const rawHtml = typeof data.rawHtml === 'string' ? data.rawHtml : '';
    if ((!markdown && !rawHtml) || !Number.isInteger(metadata.statusCode)) return null;
    const rawLinks = Array.isArray(data.links)
      ? data.links.filter((link): link is string => typeof link === 'string')
      : undefined;
    return {
      status: metadata.statusCode as number,
      contentType: markdown
        ? 'text/markdown'
        : typeof metadata.contentType === 'string'
          ? metadata.contentType
          : 'text/html',
      body: rawHtml || markdown || '',
      markdown,
      links: rawLinks,
      title: typeof metadata.title === 'string' ? metadata.title : null,
    };
  }

  #parseSearchItems(items: unknown[], site: string | null): ProviderResult[] {
    return items.map(record).flatMap((item) => {
      if (typeof item.url !== 'string') return [];
      let host: string;
      try {
        host = new URL(item.url).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        return [];
      }
      if (!host.includes('.') || (site && host !== site && !host.endsWith(`.${site}`))) return [];
      return [{ url: item.url, title: item.title, content: item.description }];
    });
  }

  async #searchOnce(
    query: string,
    site: string | null,
    maxResults: number,
    signal?: AbortSignal,
  ): Promise<ProviderResult[] | null> {
    const v2Body = {
      query,
      limit: maxResults,
      sources: ['web'],
    };
    let v2SucceededEmpty = false;
    const v2Attempts = this.#v1SearchMissing ? 1 : 2;
    for (let attempt = 0; attempt < v2Attempts; attempt++) {
      const outcome = await this.#postDetailed(
        '/v2/search',
        v2Body,
        this.#searchTimeoutMs,
        signal,
        0,
      );
      if (outcome.upstreamError) return null;
      const web = record(outcome.json?.data).web;
      if (Array.isArray(web)) return this.#parseSearchItems(web, site);
      if (outcome.json?.success === true) v2SucceededEmpty = true;
      if (attempt + 1 < v2Attempts) {
        signal?.throwIfAborted();
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    if (this.#v1SearchMissing) return v2SucceededEmpty ? [] : null;
    const v1Outcome = await this.#postDetailed(
      '/v1/search',
      {
        query,
        limit: maxResults,
      },
      this.#searchTimeoutMs,
      signal,
      0,
    );
    if (v1Outcome.endpointMissing) {
      this.#v1SearchMissing = true;
      return v2SucceededEmpty ? [] : null;
    }
    if (v1Outcome.upstreamError) return null;
    const v1Items = Array.isArray(v1Outcome.json?.data)
      ? v1Outcome.json.data
      : record(v1Outcome.json?.data).web;
    if (Array.isArray(v1Items)) return this.#parseSearchItems(v1Items, site);
    if (v1Outcome.json?.success === true || v2SucceededEmpty) return [];
    return null;
  }

  async search(
    { query, site, maxResults }: { query: string; site: string | null; maxResults: number },
    signal?: AbortSignal,
  ): Promise<ProviderResult[] | null> {
    await this.#acquireSearchSlot(signal);
    try {
      const scopedQuery =
        site && !new RegExp(`\\bsite:${site.replace(/\./g, '\\.')}\\b`, 'i').test(query)
          ? `site:${site} ${query}`
          : query;
      const first = await this.#searchOnce(scopedQuery, site, maxResults, signal);
      if (first === null) return null;
      if (first.length > 0) return first;
      const relaxedQuery = relaxSiteQuery(scopedQuery);
      if (relaxedQuery && relaxedQuery !== scopedQuery) {
        const relaxed = await this.#searchOnce(relaxedQuery, site, maxResults, signal);
        if (relaxed && relaxed.length > 0) return relaxed;
      }
      return [];
    } finally {
      this.#releaseSearchSlot();
    }
  }
}

export function homeFirecrawl(options: HomeFirecrawlOptions = {}) {
  const base = options.base === undefined ? homeFirecrawlBase() : options.base;
  return base ? new HomeFirecrawl({ ...options, base }) : null;
}
