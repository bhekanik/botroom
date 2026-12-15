import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WorkspaceState } from '@/data/schema';
import { stateKey } from '@/data/state-key';
import { fetchState } from '@/live/state';
import {
  emptyTranscript,
  loadEarlier,
  mergePage,
  resetTranscriptClocks,
  syncTranscript,
  type Page,
  type View,
} from '@/transcript/transcript-window';
import { BOT, CHAT, snapshot } from '../workspace/harness';

const TOTAL = 30;
const entry = (i: number) => ({
  id: 100 + i * 2,
  model: [{ role: i % 2 ? 'assistant' : 'user', content: `m${i}`, timestamp: 1_000 + i }],
});
function page(start: number, end: number, docs?: Record<string, unknown>, total = TOTAL): Page {
  const entries = Array.from({ length: end - start }, (_, i) =>
    entry(start + i),
  ) as unknown as Page['entries'];
  return {
    entries,
    window: {
      start,
      total,
      firstId: entries[0]?.id ?? null,
      lastId: entries.at(-1)?.id ?? null,
      hasEarlier: start > 0,
      hasLater: end < total,
    },
    ...(docs ? { docs } : {}),
  };
}
const view = (start: number, end: number, docs: Record<string, unknown> = {}): View =>
  ({ ...page(start, end), docs }) as unknown as View;
const ids = (v: View) => v.entries.map((e) => Number(e.id));
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => 100 + (a + i) * 2);

beforeEach(() => resetTranscriptClocks());
afterEach(() => vi.unstubAllGlobals());

test('an earlier page, a delta and a repeat merge into one run: no duplicates, no gaps, in order', () => {
  let v = view(20, 28);
  v = mergePage(v, page(10, 20), false);
  expect(ids(v)).toEqual(range(10, 28));
  v = mergePage(v, page(28, 30), false);
  expect(ids(v)).toEqual(range(10, 30));
  expect(v.window).toMatchObject({
    start: 10,
    total: 30,
    hasEarlier: true,
    hasLater: false,
    firstId: 120,
    lastId: 158,
  });
  expect(mergePage(v, page(10, 20), false)).toBe(v);
  expect(ids(mergePage(view(20, 28), page(24, 30), false))).toEqual(range(20, 30));
});

function server(handler: (query: URLSearchParams) => unknown) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      calls.push(path);
      if (calls.length > 12) return new Promise<Response>(() => {});
      const query = new URL(path, 'http://x').searchParams;
      const body = handler(query);
      const failed = !!body && typeof body === 'object' && 'error' in body;
      return new Response(
        JSON.stringify(
          failed
            ? {
                error: {
                  code: 'stale_cursor',
                  message: String((body as { error: unknown }).error),
                },
              }
            : { data: body, meta: {} },
        ),
        { status: failed ? 409 : 200, headers: { 'Content-Type': 'application/json' } },
      );
    }),
  );
  return calls;
}
const wire = (p: Page) => ({
  entries: p.entries,
  window: p.window,
  ...(p.docs ? { docs: p.docs } : {}),
});
const open = (initial: View) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(stateKey('here'), { ...snapshot(), view: initial } satisfies WorkspaceState);
  return { client, view: () => client.getQueryData<WorkspaceState>(stateKey('here'))!.view! };
};

test('events during a sync are not lost: one more pass picks them up', async () => {
  let total = 26;
  const calls = server((q) =>
    wire(page((Number(q.get('after')) - 100) / 2 + 1, total, undefined, total)),
  );
  const { client, view: current } = open(view(20, 24));
  const first = syncTranscript(client, 'here', { immediate: true });
  total = 28;
  void syncTranscript(client, 'here');
  await first;
  await vi.waitFor(() => expect(ids(current())).toEqual(range(20, 28)));
  expect(calls.length).toBeGreaterThanOrEqual(2);
});

test('an unknown cursor falls back to one full snapshot instead of looping', async () => {
  const calls = server((q) =>
    q.has('after')
      ? { error: 'gone' }
      : { bots: [BOT], chats: [CHAT], view: { ...wire(page(0, 3, {}, 3)), docs: {} } },
  );
  const { client, view: current } = open(view(20, 24));
  const stop = new QueryObserver(client, {
    queryKey: stateKey('here'),
    queryFn: ({ signal }) => fetchState('here', signal, client, { streamLive: true }),
  }).subscribe(() => {});
  try {
    await syncTranscript(client, 'here', { immediate: true });
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ids(current())).toEqual(range(0, 3));
    expect(current().window).toMatchObject({ start: 0, total: 3, hasLater: false });
    expect(calls.map((path) => path.split('?')[0])).toEqual([
      '/api/v1/chats/here/transcript',
      '/api/v1/workspace',
    ]);
  } finally {
    stop();
  }
});

function gatedServer(
  handler: (query: URLSearchParams) => unknown,
  gateWhen: (query: URLSearchParams) => boolean,
) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      const query = new URL(path, 'http://x').searchParams;
      if (gateWhen(query)) await gate;
      return new Response(JSON.stringify({ data: handler(query), meta: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  return release;
}

test('an earlier page that lands after the conversation was cleared does not bring the entries back', async () => {
  const release = gatedServer(
    () => wire(page(2, 10)),
    () => true,
  );
  const { client, view: current } = open(view(10, 14));
  const earlier = loadEarlier(client, 'here');
  emptyTranscript(client, 'here');
  release();
  await earlier;
  expect(current().entries).toEqual([]);
});
