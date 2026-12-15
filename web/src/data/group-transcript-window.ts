export type GroupWindow = {
  start: number;
  total: number;
  firstId: string | null;
  lastId: string | null;
  hasEarlier: boolean;
  hasLater: boolean;
};
type Page = { items: { id: string }[]; window?: GroupWindow };
export type GroupCursor =
  | { before: string }
  | { after: string }
  | { entry: string }
  | Record<string, never>;

function position(page: Page): GroupWindow {
  return (
    page.window ?? {
      start: 0,
      total: page.items.length,
      firstId: page.items[0]?.id ?? null,
      lastId: page.items.at(-1)?.id ?? null,
      hasEarlier: false,
      hasLater: false,
    }
  );
}

function mergeGroupPages<T extends Page>(held: T | undefined, page: T): T | null {
  if (!held) return page;
  const a = position(held),
    b = position(page),
    end = a.start + held.items.length,
    nextEnd = b.start + page.items.length;
  if (b.start > end || nextEnd < a.start || b.total < Math.max(a.total, end, nextEnd)) return null;
  for (let at = Math.max(a.start, b.start); at < Math.min(end, nextEnd); at++) {
    if (held.items[at - a.start]?.id !== page.items[at - b.start]?.id) return null;
  }
  const items = [
    ...page.items.slice(0, Math.max(0, a.start - b.start)),
    ...held.items,
    ...page.items.slice(Math.max(0, end - b.start)),
  ];
  if (new Set(items.map((item) => item.id)).size !== items.length) return null;
  const newest = new Map(page.items.map((item) => [item.id, item]));
  const start = Math.min(a.start, b.start);
  return {
    ...page,
    items: items.map((item) => newest.get(item.id) ?? item),
    window: {
      start,
      total: b.total,
      firstId: items[0]?.id ?? null,
      lastId: items.at(-1)?.id ?? null,
      hasEarlier: start > 0,
      hasLater: start + items.length < b.total,
    },
  };
}

export class GroupTranscriptReader<T extends Page> {
  private queue: Promise<unknown> = Promise.resolve();
  private lastStart = 0;
  constructor(
    private load: (cursor: GroupCursor, signal?: AbortSignal) => Promise<T>,
    private held: () => T | undefined,
    private publish: (page: T) => void,
    readonly current: () => boolean,
    private minimumGap = 60,
  ) {}

  tail(signal?: AbortSignal) {
    return this.enqueue(async () => {
      let page = await this.fetch({}, signal);
      let held = this.held();
      if (held && position(page).start > position(held).start + held.items.length) {
        await this.forward(signal);
        page = await this.fetch({}, signal);
        held = this.held();
      }
      this.publish(mergeGroupPages(held, page) ?? page);
      return this.held() ?? page;
    });
  }

  earlier(signal?: AbortSignal) {
    return this.enqueue(async () => {
      const held = this.held(),
        first = held?.items[0]?.id;
      if (!held || !position(held).hasEarlier || !first) return held;
      const page = await this.fetch({ before: first }, signal);
      if (position(page).start + page.items.length !== position(held).start)
        throw new Error('This group changed. Reload before reading earlier messages.');
      const merged = mergeGroupPages(held, page);
      if (!merged) throw new Error('This group changed. Reload before reading earlier messages.');
      this.publish(merged);
      return merged;
    });
  }

  source(id: string, signal?: AbortSignal) {
    return this.enqueue(async () => {
      if (this.held()?.items.some((item) => item.id === id)) return;
      const page = await this.fetch({ entry: id }, signal);
      if (!page.items.some((item) => item.id === id))
        throw new Error('This message is no longer available.');
      this.publish(page);
    });
  }

  private async forward(signal?: AbortSignal) {
    do {
      const held = this.held(),
        last = held?.items.at(-1)?.id;
      if (!held || !last) return;
      const page = await this.fetch({ after: last }, signal);
      if (position(page).start !== position(held).start + held.items.length)
        throw new Error('This group changed. Reload it.');
      const merged = mergeGroupPages(held, page);
      if (!merged) throw new Error('This group changed. Reload it.');
      this.publish(merged);
      if (!position(page).hasLater || !page.items.length) return;
    } while (this.current());
  }
  private async fetch(cursor: GroupCursor, signal?: AbortSignal) {
    const wait = this.lastStart + this.minimumGap - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.assertCurrent(signal);
    this.lastStart = Date.now();
    const page = await this.load(cursor, signal);
    this.assertCurrent(signal);
    return page;
  }
  private assertCurrent(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!this.current()) throw new DOMException('The group account changed.', 'AbortError');
  }
  private enqueue<R>(work: () => Promise<R>): Promise<R> {
    const result = this.queue.then(work, work);
    this.queue = result.catch(() => {});
    return result;
  }
}
