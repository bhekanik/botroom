export type BurstTiming = {
  quietMs: number;
  mediaQuietMs: number;
  maxMs: number;
};

type Burst<Item> = {
  items: Item[];
  openedAt: number;
  media: boolean;
  timer: ReturnType<typeof setTimeout>;
};

export function createBursts<Item>(
  timing: BurstTiming,
  flush: (account: string, items: Item[]) => Promise<void>,
  failed: (error: unknown, account: string, items: Item[]) => void,
) {
  const open = new Map<string, Burst<Item>>();
  const chains = new Map<string, Promise<void>>();

  function close(account: string) {
    const burst = open.get(account);
    if (!burst) return;
    clearTimeout(burst.timer);
    open.delete(account);
    const chain = (chains.get(account) ?? Promise.resolve())
      .then(() => flush(account, burst.items))
      .catch((error) => failed(error, account, burst.items));
    chains.set(account, chain);
    void chain.finally(() => {
      if (chains.get(account) === chain) chains.delete(account);
    });
  }

  return {
    add(account: string, item: Item, media: boolean) {
      const burst = open.get(account) ?? {
        items: [],
        openedAt: Date.now(),
        media: false,
        timer: setTimeout(() => {}, 0),
      };
      clearTimeout(burst.timer);
      burst.items.push(item);
      burst.media ||= media;
      const quiet = burst.media ? timing.mediaQuietMs : timing.quietMs;
      const left = Math.max(0, burst.openedAt + timing.maxMs - Date.now());
      burst.timer = setTimeout(() => close(account), Math.min(quiet, left));
      open.set(account, burst);
    },
    waiting: (account: string): Item[] => open.get(account)?.items ?? [],
  };
}
