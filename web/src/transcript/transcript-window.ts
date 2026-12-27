import type { QueryClient } from '@tanstack/react-query';
import { parseTranscriptPage } from '../../../contracts/generated/client.generated.mjs';
import type { TranscriptClientPage } from '../../../contracts/generated/api-types.generated.ts';
import { getV1, patchState, transcriptPath, stateKey, type WorkspaceState } from '@/data';

export type View = NonNullable<WorkspaceState['view']>;
export type Entry = View['entries'][number];
export type TranscriptWindow = NonNullable<View['window']>;
export type Receipt = View['receipts'][number];
export type Page = TranscriptClientPage;
export type Cursor =
  | { before: string }
  | { after: string }
  | { around: string }
  | { entry: string }
  | Record<string, never>;

export function windowOf(view: View): TranscriptWindow {
  if (view.window) return view.window;
  const { entries } = view;
  return {
    start: 0,
    total: entries.length,
    firstId: entries[0]?.id ?? null,
    lastId: entries.at(-1)?.id ?? null,
    hasEarlier: false,
    hasLater: false,
  };
}

function withReceipts(held: Receipt[], added: Receipt[] | undefined): Receipt[] {
  if (!added?.length) return held;
  const have = new Set(held.map((receipt) => receipt.id));
  const fresh = added.filter((receipt) => !have.has(receipt.id));
  return fresh.length ? [...held, ...fresh] : held;
}

const sameId = (a: Entry | undefined, b: Entry | undefined) =>
  !!a && !!b && String(a.id) === String(b.id);

export function mergePage(view: View | null, page: Page, takeDocs: boolean): View {
  const docs = takeDocs && page.docs ? page.docs : (view?.docs ?? {});
  const replace = (): View => ({
    ...(view ?? { docs: {}, receipts: [] }),
    entries: page.entries,
    window: page.window,
    docs,
    receipts: page.receipts ?? [],
  });
  if (!view) return replace();
  const have = windowOf(view);
  const cs = have.start,
    ce = cs + view.entries.length;
  const ps = page.window.start,
    pe = ps + page.entries.length;
  if (ps > ce || pe < cs) return replace();
  const from = Math.max(cs, ps),
    to = Math.min(ce, pe);
  if (
    to > from &&
    (!sameId(view.entries[from - cs], page.entries[from - ps]) ||
      !sameId(view.entries[to - 1 - cs], page.entries[to - 1 - ps]))
  )
    return replace();
  const start = Math.min(cs, ps),
    end = Math.max(ce, pe);
  const total = Math.max(have.total, page.window.total, end);
  const grown = start < cs || end > ce;
  const entries = !grown
    ? view.entries
    : [
        ...page.entries.slice(0, Math.max(0, cs - ps)),
        ...view.entries,
        ...(pe > ce ? page.entries.slice(ce - ps) : []),
      ];
  const next = {
    start,
    total,
    firstId: entries[0]?.id ?? null,
    lastId: entries.at(-1)?.id ?? null,
    hasEarlier: start > 0,
    hasLater: end < total,
  };
  const receipts = withReceipts(view.receipts, page.receipts);
  const same =
    !grown &&
    docs === view.docs &&
    receipts === view.receipts &&
    have.total === total &&
    have.hasLater === next.hasLater &&
    have.hasEarlier === next.hasEarlier;
  return same ? view : { ...view, entries, window: next, docs, receipts };
}

const docsClock = new Map<string, number>();
export function takeDocs(chatId: string, started: number): boolean {
  if ((docsClock.get(chatId) ?? 0) > started) return false;
  docsClock.set(chatId, started);
  return true;
}
export function resetTranscriptClocks() {
  docsClock.clear();
  syncs.clear();
  full.clear();
  runs.clear();
}

export const transcriptRunEvents = {
  'load-earlier': { replacesRun: false, staleWhenRunReplaced: true },
  'forward-sync': { replacesRun: false, staleWhenRunReplaced: true },
  jump: { replacesRun: true, staleWhenRunReplaced: false },
  clear: { replacesRun: true, staleWhenRunReplaced: false },
} as const;
export type TranscriptRunEvent = keyof typeof transcriptRunEvents;
const runs = new Map<string, number>();
const runOf = (chatId: string) => runs.get(chatId) ?? 0;
function mayApply(chatId: string, event: TranscriptRunEvent, run: number): boolean {
  const rule = transcriptRunEvents[event];
  if (rule.staleWhenRunReplaced && runOf(chatId) !== run) return false;
  if (rule.replacesRun) runs.set(chatId, runOf(chatId) + 1);
  return true;
}

const full = new Set<string>();
export const needFullSnapshot = (chatId: string) => {
  full.add(chatId);
};
export const takeFullSnapshot = (chatId: string) => full.delete(chatId);
export const wantsFullSnapshot = (chatId: string) => full.has(chatId);

export function emptyTranscript(client: QueryClient, chatId: string) {
  mayApply(chatId, 'clear', runOf(chatId));
  needFullSnapshot(chatId);
  client.setQueryData<WorkspaceState>(stateKey(chatId), (state) =>
    state?.view
      ? {
          ...state,
          view: {
            ...state.view,
            entries: [],
            receipts: [],
            docs: {},
            window: {
              start: 0,
              total: 0,
              firstId: null,
              lastId: null,
              hasEarlier: false,
              hasLater: false,
            },
          },
        }
      : state,
  );
}

export async function fetchTranscript(
  chatId: string,
  cursor: Cursor,
  signal?: AbortSignal,
): Promise<Page> {
  return parseTranscriptPage(await getV1(transcriptPath(chatId, { ...cursor }), signal));
}

function apply(client: QueryClient, chatId: string, page: Page, started: number) {
  const docs = takeDocs(chatId, started);
  const query = client.getQueryCache().find({ queryKey: stateKey(chatId), exact: true });
  if (query)
    patchState(client, query, (state) => ({ ...state, view: mergePage(state.view, page, docs) }));
}

export async function loadEarlier(client: QueryClient, chatId: string): Promise<void> {
  const view = client.getQueryData<WorkspaceState>(stateKey(chatId))?.view;
  const first = view?.entries[0];
  if (!view || !first || !windowOf(view).hasEarlier) return;
  const started = Date.now();
  const run = runOf(chatId);
  const page = await fetchTranscript(chatId, { before: String(first.id) });
  if (!mayApply(chatId, 'load-earlier', run)) return;
  if (page.window.start + page.entries.length !== windowOf(view).start) {
    needFullSnapshot(chatId);
    void client.invalidateQueries({ queryKey: stateKey(chatId), exact: true });
    return;
  }
  apply(client, chatId, page, started);
}

export async function loadAround(
  client: QueryClient,
  chatId: string,
  target: { entry: string } | { around: string },
): Promise<boolean> {
  const view = client.getQueryData<WorkspaceState>(stateKey(chatId))?.view;
  if (!view) return false;
  if ('entry' in target && view.entries.some((entry) => String(entry.id) === target.entry))
    return true;
  const started = Date.now();
  let page: Page;
  try {
    page = await fetchTranscript(chatId, target);
  } catch {
    return false;
  }
  mayApply(chatId, 'jump', runOf(chatId));
  apply(client, chatId, page, started);
  await syncTranscript(client, chatId, { immediate: true });
  return true;
}

export async function loadJournalEntry(
  client: QueryClient,
  chatId: string,
  journalId: string,
): Promise<boolean> {
  if (!client.getQueryData<WorkspaceState>(stateKey(chatId))?.view) return false;
  const started = Date.now();
  let page: Page;
  try {
    page = parseTranscriptPage(await getV1(transcriptPath(chatId, { journal: journalId })));
  } catch {
    return false;
  }
  mayApply(chatId, 'jump', runOf(chatId));
  apply(client, chatId, page, started);
  await syncTranscript(client, chatId, { immediate: true });
  return true;
}

const MIN_GAP_MS = 60;
type Sync = {
  running: Promise<void> | null;
  again: boolean;
  last: number;
  timer: ReturnType<typeof setTimeout> | null;
};
const syncs = new Map<string, Sync>();

export function syncTranscript(
  client: QueryClient,
  chatId: string,
  { immediate = false }: { immediate?: boolean } = {},
): Promise<void> {
  let sync = syncs.get(chatId);
  if (!sync) {
    sync = { running: null, again: false, last: 0, timer: null };
    syncs.set(chatId, sync);
  }
  const state = sync;
  if (state.running) {
    state.again = true;
    return state.running;
  }
  const wait = immediate ? 0 : state.last + MIN_GAP_MS - Date.now();
  if (wait > 0) {
    state.again = true;
    if (!state.timer)
      state.timer = setTimeout(() => {
        state.timer = null;
        state.again = false;
        void syncTranscript(client, chatId, { immediate: true });
      }, wait);
    return Promise.resolve();
  }
  state.running = (async () => {
    try {
      let more = true;
      while (more) {
        state.again = false;
        state.last = Date.now();
        const view = client.getQueryData<WorkspaceState>(stateKey(chatId))?.view;
        if (!view) return;
        const last = view.entries.at(-1);
        const started = Date.now();
        const run = runOf(chatId);
        let page: Page;
        try {
          page = await fetchTranscript(chatId, last ? { after: String(last.id) } : {});
        } catch {
          needFullSnapshot(chatId);
          void client.invalidateQueries({ queryKey: stateKey(chatId), exact: true });
          return;
        }
        if (!mayApply(chatId, 'forward-sync', run)) continue;
        if (last && page.window.start !== windowOf(view).start + view.entries.length) {
          needFullSnapshot(chatId);
          void client.invalidateQueries({ queryKey: stateKey(chatId), exact: true });
          return;
        }
        apply(client, chatId, page, started);
        const filling = page.window.hasLater && page.entries.length > 0;
        more = filling || state.again;
        if (more && !filling)
          await new Promise((resolve) =>
            setTimeout(resolve, Math.max(0, state.last + MIN_GAP_MS - Date.now())),
          );
      }
    } finally {
      state.running = null;
    }
  })();
  return state.running;
}
