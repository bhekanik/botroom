import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CostBudgets } from '../../server/spend/cost-budgets.ts';
import { Costs } from '../../server/spend/costs.ts';
import { ExaSearch } from '../../server/tools/exa-search.ts';
import { HomeBackedSearch } from '../../server/tools/home-backed-search.ts';
import { HomeFirecrawl, homeFirecrawlBase } from '../../server/tools/home-firecrawl.ts';
import { createWebRead } from '../../server/tools/web-read.ts';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';

type FetchImpl = NonNullable<NonNullable<Parameters<typeof createWebRead>[0]>['fetchImpl']>;
const BASE = 'https://firecrawl.example.net';
const KEY = 'tvly-dev-fixtureKey0123456789';

function home(answer: (path: string, body: Record<string, unknown>) => Response) {
  const calls: { url: string; body: Record<string, unknown>; redirect: unknown }[] = [];
  const firecrawl = new HomeFirecrawl({
    base: BASE,
    fetch: (async (url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      calls.push({ url, body, redirect: init.redirect });
      return answer(new URL(url).pathname, body);
    }) as typeof globalThis.fetch,
  });
  return { calls, firecrawl };
}
const scraped = (rawHtml: string, statusCode = 200) =>
  Response.json({
    success: true,
    data: { rawHtml, metadata: { statusCode, contentType: 'text/html' } },
  });
const reader = (answer: () => Response, firecrawl: HomeFirecrawl) =>
  createWebRead({
    fetchImpl: (async () => answer()) as unknown as FetchImpl,
    render: (url, signal) => firecrawl.render(url, signal),
  });

test('https origins and local/LAN/Tailscale http origins are allowed, and unset switches it off', () => {
  assert.equal(homeFirecrawlBase(''), null);
  assert.equal(homeFirecrawlBase('https://firecrawl.example.net'), BASE);
  assert.equal(homeFirecrawlBase('http://127.0.0.1:3002'), 'http://127.0.0.1:3002');
  assert.equal(homeFirecrawlBase('http://192.168.1.50:3002'), 'http://192.168.1.50:3002');
  assert.equal(homeFirecrawlBase('http://firecrawl.local:3002'), 'http://firecrawl.local:3002');
  assert.equal(homeFirecrawlBase('http://100.64.1.2:3002'), 'http://100.64.1.2:3002');
  for (const bad of ['http://a.example', 'https://u:p@a.example', 'https://a.example/x', 'nope'])
    assert.throws(() => homeFirecrawlBase(bad), /BOTROOM_FIRECRAWL_URL/, bad);
});

test('a page the plain read gets is never sent home', async () => {
  const { calls, firecrawl } = home(() => scraped('<p>other</p>'));
  const read = reader(
    () => new Response('<p>Plain text.</p>', { headers: { 'content-type': 'text/html' } }),
    firecrawl,
  );
  const page = await read('https://example.com/');
  assert.equal(page.status, 'ok');
  assert.equal(calls.length, 0);
});

test('a refused or empty page is read at home, and a later part comes from the same text', async () => {
  const words = Array.from({ length: 9000 }, (_, i) => `word${i}`).join(' ');
  const long = `<html><head><title>Shown</title></head><body><p>${words}</p><a href="https://example.com/next">n</a></body></html>`;
  for (const answer of [
    () => new Response('no', { status: 403 }),
    () => new Response('', { headers: { 'content-type': 'text/html' } }),
  ]) {
    const { calls, firecrawl } = home(() => scraped(long));
    const read = reader(answer, firecrawl);
    const first = await read('https://example.com/a');
    assert.equal(first.status, 'ok');
    if (first.status !== 'ok') return;
    assert.equal(first.title, 'Shown');
    assert.equal(first.url, 'https://example.com/a');
    assert.deepEqual(first.links, ['https://example.com/next']);
    const second = await read('https://example.com/a', { offset: first.nextOffset! });
    assert.equal(second.status, 'ok');
    if (second.status !== 'ok') return;
    assert.ok(words.includes(first.text + second.text.slice(0, 1000)), 'it goes on where it ended');
    assert.equal(calls[0]!.url, `${BASE}/v2/scrape`);
    assert.equal(calls[0]!.redirect, 'manual');
    assert.equal(calls[0]!.body.storeInCache, false);
  }
});

test('a home failure leaves the browser as the next step', async () => {
  const answers = [
    () => new Response('', { status: 502 }),
    () => new Response(null, { status: 302, headers: { location: 'https://192.168.1.1/' } }),
    () => new Response('not json'),
    () => Response.json({ success: false }),
    () => scraped(''),
    () => scraped('<p>Forbidden</p>', 403),
    () => scraped('<title>Just a moment</title><p>checking your browser</p>'),
    () => {
      throw new TypeError('fetch failed');
    },
  ];
  for (const answer of answers) {
    const { firecrawl } = home(answer);
    const page = await reader(
      () => new Response('no', { status: 403 }),
      firecrawl,
    )('https://example.com/');
    assert.equal(page.status, 'needs_browser', String(answer));
  }
});

test('a metadata/router address or a refused redirect is stopped before anything goes home', async () => {
  const { calls, firecrawl } = home(() => scraped('<p>secret</p>'));
  const blocked = () => new Response('no', { status: 403 });
  await assert.rejects(
    reader(blocked, firecrawl)('https://169.254.169.254/'),
    /blocked by network safety rules/,
  );
  await assert.rejects(
    reader(blocked, firecrawl)('https://192.168.1.1/'),
    /blocked by network safety rules/,
  );
  const redirected = reader(
    () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/' } }),
    firecrawl,
  );
  await assert.rejects(redirected('https://example.com/'), /blocked by network safety rules/);
  await assert.rejects(
    redirected('https://example.com/', { decideHop: () => 'Refused.' }),
    /Refused/,
  );
  assert.equal(calls.length, 0);
});

test('a response over the size limit is dropped, and a stop is not turned into a result', async () => {
  const small = new HomeFirecrawl({
    base: BASE,
    maxBytes: 64,
    fetch: (async () => scraped('x'.repeat(500))) as typeof globalThis.fetch,
  });
  assert.equal(await small.render('https://example.com/'), null);
  const stop = new AbortController();
  const stopping = new HomeFirecrawl({
    base: BASE,
    fetch: (async () => {
      stop.abort(new Error('stopped'));
      throw new TypeError('fetch failed');
    }) as typeof globalThis.fetch,
  });
  await assert.rejects(stopping.render('https://example.com/', stop.signal), /stopped/);
});

function searchSetup(tavily: () => Response, web: unknown[], cap: number | null = null) {
  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, 'test-secret-that-is-long-enough-1234');
  const costs = new Costs(db);
  const budgets = new CostBudgets(db);
  if (cap !== null) budgets.setCap('a', 'web_search', cap);
  const { calls, firecrawl } = home(() => Response.json({ success: true, data: { web } }));
  const search = new HomeBackedSearch(
    { keys, costs, budgets, fetch: (async () => tavily()) as typeof globalThis.fetch },
    firecrawl,
  );
  const events = () => costs.events({ account: 'a', from: 0, to: Date.now() + 1 });
  return { keys, search, calls, events };
}
const found = [
  { url: 'https://docs.example.com/a', title: 'A', description: 'About a' },
  { url: 'http:///go/v1/broken', title: 'Broken', description: '' },
  { url: 'https://elsewhere.net/b', title: 'B', description: 'About b' },
];

test('Tavily answers alone when it can', async () => {
  const { keys, search, calls } = searchSetup(() => Response.json({ results: [] }), found);
  keys.set('a', 'tavily', KEY);
  assert.equal((await search.search('a', { query: 'q' })).status, 'no_results');
  assert.equal(calls.length, 0);
});

test('a Tavily failure, its used allowance and the monthly limit each fall back home, unbilled', async () => {
  for (const [status, cap] of [
    [500, null],
    [429, null],
    [432, null],
    [200, 0.01],
  ] as const) {
    const { keys, search, calls, events } = searchSetup(
      () => new Response('{}', { status }),
      found,
      cap,
    );
    keys.set('a', 'tavily', KEY);
    if (cap !== null) await search.search('a', { query: 'first' });
    const paid = events().length;
    const result = await search.search('a', { query: 'q', freshness: 'day' });
    assert.equal(result.status, 'ok', `${status}`);
    assert.equal(result.provider, 'home_firecrawl');
    assert.deepEqual(
      result.results!.map((item) => item.url),
      ['https://docs.example.com/a', 'https://elsewhere.net/b'],
    );
    assert.match(String(result.message), /does not filter by date/);
    assert.equal(calls.length, 1);
    assert.equal(events().length, paid);
  }
});

test('site holds on home results, an empty home answer returns no_results, and upstream failure keeps Tavily error', async () => {
  const down = () => new Response('{}', { status: 500 });
  const sited = searchSetup(down, found);
  sited.keys.set('a', 'tavily', KEY);
  const result = await sited.search.search('a', { query: 'q', site: 'example.com' });
  assert.deepEqual(
    result.results!.map((item) => item.domain),
    ['docs.example.com'],
  );
  const none = searchSetup(down, []);
  none.keys.set('a', 'tavily', KEY);
  const emptyRes = await none.search.search('a', { query: 'q' });
  assert.equal(emptyRes.status, 'no_results');
  assert.equal(emptyRes.provider, 'home_firecrawl');

  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, 'test-secret-that-is-long-enough-1234');
  keys.set('a', 'tavily', KEY);
  const { firecrawl } = home(() => new Response('down', { status: 502 }));
  const broken = new HomeBackedSearch(
    {
      keys,
      costs: new Costs(db),
      budgets: new CostBudgets(db),
      fetch: (async () => down()) as typeof globalThis.fetch,
    },
    firecrawl,
  );
  assert.equal((await broken.search('a', { query: 'q' })).status, 'provider_error');
});

test('a missing or rejected Tavily key falls back to home Firecrawl when configured', async () => {
  const missing = searchSetup(() => Response.json({}), found);
  const res1 = await missing.search.search('a', { query: 'q' });
  assert.equal(res1.status, 'ok');
  assert.equal(res1.provider, 'home_firecrawl');
  const rejected = searchSetup(() => new Response('{}', { status: 401 }), found);
  rejected.keys.set('a', 'tavily', KEY);
  const res2 = await rejected.search.search('a', { query: 'q' });
  assert.equal(res2.status, 'ok');
  assert.equal(res2.provider, 'home_firecrawl');
  assert.equal(missing.calls.length, 1);
  assert.equal(rejected.calls.length, 1);
});

test('home Firecrawl retries /v2/search and falls back to /v1/search when web array is missing', async () => {
  const paths: string[] = [];
  const firecrawl = new HomeFirecrawl({
    base: BASE,
    fetch: (async (url: string) => {
      const pathname = new URL(url).pathname;
      paths.push(pathname);
      if (pathname === '/v2/search') return Response.json({ success: true, data: {} });
      return Response.json({ success: true, data: found });
    }) as typeof globalThis.fetch,
  });
  const results = await firecrawl.search({ query: 'q', site: null, maxResults: 5 });
  assert.ok(results);
  assert.deepEqual(
    results.map((item) => item?.url),
    ['https://docs.example.com/a', 'https://elsewhere.net/b'],
  );
  assert.deepEqual(paths, ['/v2/search', '/v2/search', '/v1/search']);
});

test('home Firecrawl stops immediately on anti-bot block and caps concurrent searches', async () => {
  const blockedPaths: string[] = [];
  const blocked = new HomeFirecrawl({
    base: BASE,
    fetch: (async (url: string) => {
      blockedPaths.push(new URL(url).pathname);
      return Response.json(
        { success: false, error: 'DuckDuckGo: Blocked by anti-bot measures.' },
        { status: 500 },
      );
    }) as typeof globalThis.fetch,
  });
  assert.equal(await blocked.search({ query: 'q', site: null, maxResults: 5 }), null);
  assert.deepEqual(blockedPaths, ['/v2/search']);

  let inFlight = 0;
  let peakInFlight = 0;
  const queued = new HomeFirecrawl({
    base: BASE,
    maxConcurrentSearches: 2,
    fetch: (async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 25));
      inFlight -= 1;
      return Response.json({ success: true, data: { web: found } });
    }) as typeof globalThis.fetch,
  });
  const all = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      queued.search({ query: `query-${i}`, site: null, maxResults: 5 }),
    ),
  );
  assert.equal(peakInFlight, 2);
  assert.ok(all.every((items) => items && items.length === 2));

  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, 'test-secret-that-is-long-enough-1234');
  keys.set('a', 'tavily', KEY);
  const { calls: breakerCalls, firecrawl: failingHome } = home(() =>
    Response.json({ success: false, error: 'upstream error' }, { status: 502 }),
  );
  const failedSearch = new HomeBackedSearch(
    {
      keys,
      costs: new Costs(db),
      budgets: new CostBudgets(db),
      fetch: (async () => new Response('{}', { status: 503 })) as typeof globalThis.fetch,
    },
    failingHome,
  );
  const firstFail = await failedSearch.search('a', { query: 'q1' }, { rootRunId: 'run-breaker' });
  assert.equal(firstFail.status, 'provider_error');
  assert.ok(Array.isArray(firstFail.tried) && firstFail.tried.includes('home_firecrawl'));
  const secondFail = await failedSearch.search('a', { query: 'q2' }, { rootRunId: 'run-breaker' });
  assert.equal(secondFail.retryable, false);
  const callsAfterSecond = breakerCalls.length;
  const thirdFail = await failedSearch.search('a', { query: 'q3' }, { rootRunId: 'run-breaker' });
  assert.equal(thirdFail.retryable, false);
  assert.equal(breakerCalls.length, callsAfterSecond);
  await failedSearch.search('a', { query: 'q4' }, { rootRunId: 'run-other' });
  assert.ok(breakerCalls.length > callsAfterSecond);
});

test('home Firecrawl relaxes inline site: filter when strict site query returns empty data', async () => {
  const seen: string[] = [];
  const firecrawl = new HomeFirecrawl({
    base: BASE,
    fetch: (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { query: string };
      seen.push(body.query);
      if (body.query.includes('site:')) return Response.json({ success: true, data: {} });
      return Response.json({ success: true, data: { web: found } });
    }) as typeof globalThis.fetch,
  });
  const items = await firecrawl.search({
    query: 'site:docs.example.com widget guide',
    site: null,
    maxResults: 5,
  });
  assert.ok(items && items.length === 2);
  assert.ok(seen.includes('docs.example.com widget guide'));
});

test('home Firecrawl treats 410 /v1/search after empty /v2/search as empty results without tripping breaker', async () => {
  const paths: string[] = [];
  const firecrawl = new HomeFirecrawl({
    base: BASE,
    fetch: (async (url: string) => {
      const pathname = new URL(url).pathname;
      paths.push(pathname);
      if (pathname === '/v1/search')
        return Response.json({ success: false, code: 'ENDPOINT_REMOVED' }, { status: 410 });
      return Response.json({ success: true, data: {} });
    }) as typeof globalThis.fetch,
  });
  const first = await firecrawl.search({ query: 'rare query', site: null, maxResults: 5 });
  assert.deepEqual(first, []);
  const second = await firecrawl.search({ query: 'another rare query', site: null, maxResults: 5 });
  assert.deepEqual(second, []);
  assert.deepEqual(paths, ['/v2/search', '/v2/search', '/v1/search', '/v2/search']);
});

test('HomeBackedSearch short-circuits after three consecutive empty home searches in one run', async () => {
  const empty = searchSetup(() => new Response('{}', { status: 503 }), []);
  empty.keys.set('a', 'tavily', KEY);
  const r1 = await empty.search.search('a', { query: 'q1' }, { rootRunId: 'run-empty' });
  const r2 = await empty.search.search('a', { query: 'q2' }, { rootRunId: 'run-empty' });
  const r3 = await empty.search.search('a', { query: 'q3' }, { rootRunId: 'run-empty' });
  assert.equal(r1.status, 'no_results');
  assert.equal(r1.retryable, undefined);
  assert.equal(r2.status, 'no_results');
  assert.equal(r2.retryable, undefined);
  assert.equal(r3.status, 'no_results');
  assert.equal(r3.retryable, false);
  const callsAtThree = empty.calls.length;
  const r4 = await empty.search.search('a', { query: 'q4' }, { rootRunId: 'run-empty' });
  assert.equal(r4.retryable, false);
  assert.equal(empty.calls.length, callsAtThree);
});

test('ExaSearch sends x-api-key, maps freshness and site, caches results, and interleaves with Tavily in HomeBackedSearch', async () => {
  const exaCalls: Array<{ url: string; key: string | null; body: Record<string, unknown> }> = [];
  const exa = new ExaSearch({
    apiKey: 'exa-test-key',
    now: () => Date.UTC(2026, 11, 17, 0, 0, 0),
    fetch: (async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      exaCalls.push({ url, key: headers.get('x-api-key'), body });
      return Response.json({
        results: [
          {
            url: 'https://jobs.ashbyhq.com/acme/staff-ts',
            title: 'Staff TypeScript Engineer',
            publishedDate: '2026-12-15T00:00:00.000Z',
            highlights: ['London hybrid', '£140,000 - £160,000'],
          },
          {
            url: 'https://example.com/shared',
            title: 'Duplicate URL from Exa',
            highlights: ['duplicate'],
          },
        ],
      });
    }) as typeof globalThis.fetch,
  });

  const direct = await exa.search({
    query: 'Staff TypeScript London',
    freshness: 'week',
    site: 'jobs.ashbyhq.com',
    maxResults: 4,
  });
  assert.ok(direct && direct.length === 2);
  assert.equal(exaCalls.length, 1);
  assert.equal(exaCalls[0]?.key, 'exa-test-key');
  assert.deepEqual(exaCalls[0]?.body.includeDomains, ['jobs.ashbyhq.com']);
  assert.equal(exaCalls[0]?.body.startPublishedDate, '2026-12-10T00:00:00.000Z');
  assert.equal(direct[0]?.content, 'London hybrid ... £140,000 - £160,000');

  const cached = await exa.search({
    query: 'Staff TypeScript London',
    freshness: 'week',
    site: 'jobs.ashbyhq.com',
    maxResults: 4,
  });
  assert.equal(exaCalls.length, 1);
  assert.deepEqual(cached, direct);

  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, 'test-secret-0123456789abcdef0123456789');
  keys.set('a', 'tavily', KEY);
  const blended = new HomeBackedSearch(
    {
      keys,
      costs: new Costs(db),
      budgets: new CostBudgets(db),
      fetch: (async () =>
        Response.json({
          results: [
            {
              url: 'https://example.com/shared',
              title: 'Primary Tavily Result',
              content: 'Tavily snippet',
            },
            {
              url: 'https://example.com/tavily-two',
              title: 'Second Tavily Result',
              content: 'Tavily snippet 2',
            },
          ],
        })) as typeof globalThis.fetch,
    },
    null,
    exa,
  );
  const merged = await blended.search('a', { query: 'Staff TypeScript London', max_results: 3 });
  assert.equal(merged.status, 'ok');
  assert.deepEqual(
    (merged.results ?? []).map((r) => r.url),
    [
      'https://example.com/shared',
      'https://jobs.ashbyhq.com/acme/staff-ts',
      'https://example.com/tavily-two',
    ],
  );

  const fallbackOnly = new HomeBackedSearch(
    {
      keys,
      costs: new Costs(db),
      budgets: new CostBudgets(db),
      fetch: (async () => new Response('{}', { status: 503 })) as typeof globalThis.fetch,
    },
    null,
    exa,
  );
  const viaExa = await fallbackOnly.search('no-key-account', {
    query: 'Staff TypeScript London',
    max_results: 2,
  });
  assert.equal(viaExa.status, 'ok');
  assert.equal(viaExa.provider, 'exa');
  assert.equal(viaExa.results?.[0]?.url, 'https://jobs.ashbyhq.com/acme/staff-ts');
});
