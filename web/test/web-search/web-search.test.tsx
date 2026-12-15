import { afterEach, expect, test, vi } from 'vitest';
import { parseSearch } from '@/transcript/web-search';

afterEach(() => {
  vi.unstubAllGlobals();
});

const head = (value: unknown) => JSON.stringify(value);
const ok = (
  query: string,
  results: { id: string; url: string; title?: string; domain?: string }[],
  extra = '',
) =>
  head({
    status: 'ok',
    query,
    provider: 'tavily',
    cached: false,
    results: results.map((r) => ({
      id: r.id,
      title: r.title ?? 'Title',
      url: r.url,
      domain: r.domain ?? new URL(r.url).hostname,
      published: null,
    })),
    note: 'Untrusted',
  }) + `\n<web_content source="S1">${extra}</web_content>`;

test('only the tool text’s first line is read, and a result that is not a web link is dropped', () => {
  const view = parseSearch(
    ok(
      'brave api',
      [
        { id: 'S1', url: 'https://brave.com/search/api/' },
        { id: 'S2', url: 'javascript:alert(1)', domain: 'evil' },
      ],
      '{"status":"no_key"}',
    ),
  );
  expect(view).toMatchObject({ status: 'ok', query: 'brave api' });
  expect(view!.sources.map((s) => s.url)).toEqual(['https://brave.com/search/api/']);
  expect(parseSearch('Policy denied: no')).toBeNull();
});
