export type PlaybackBookmark = {
  id: string;
  chunk: number;
  offsetSec: number;
  globalSec: number;
  totalSec: number;
  textHash: string;
  updatedAt: number;
};

const STORAGE_KEY = 'botroom.voice.bookmarks.v1';
const MAX_BOOKMARKS = 40;
const TTL_MS = 24 * 60 * 60_000;
const MIN_SAVE_SEC = 2;
const END_MARGIN_SEC = 2;

const memory = new Map<string, PlaybackBookmark>();
let hydrated = false;

export function bookmarkTextHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function hydrate() {
  if (hydrated) return;
  hydrated = true;
  if (typeof sessionStorage === 'undefined') return;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    const cutoff = Date.now() - TTL_MS;
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as PlaybackBookmark).id === 'string' &&
        typeof (item as PlaybackBookmark).chunk === 'number' &&
        typeof (item as PlaybackBookmark).offsetSec === 'number' &&
        typeof (item as PlaybackBookmark).globalSec === 'number' &&
        typeof (item as PlaybackBookmark).totalSec === 'number' &&
        typeof (item as PlaybackBookmark).textHash === 'string' &&
        typeof (item as PlaybackBookmark).updatedAt === 'number' &&
        (item as PlaybackBookmark).updatedAt >= cutoff
      ) {
        memory.set((item as PlaybackBookmark).id, item as PlaybackBookmark);
      }
    }
  } catch {}
}

function persist() {
  if (typeof sessionStorage === 'undefined') return;
  try {
    const recent = [...memory.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_BOOKMARKS);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(recent));
  } catch {}
}

export function saveBookmark(bookmark: PlaybackBookmark): void {
  hydrate();
  if (
    !Number.isFinite(bookmark.globalSec) ||
    bookmark.globalSec < MIN_SAVE_SEC ||
    (bookmark.totalSec > 0 && bookmark.totalSec - bookmark.globalSec < END_MARGIN_SEC)
  ) {
    return;
  }
  memory.delete(bookmark.id);
  memory.set(bookmark.id, bookmark);
  while (memory.size > MAX_BOOKMARKS) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
  persist();
}

export function loadBookmark(id: string, textHash?: string): PlaybackBookmark | null {
  hydrate();
  const hit = memory.get(id);
  if (!hit) return null;
  if (Date.now() - hit.updatedAt >= TTL_MS) {
    memory.delete(id);
    persist();
    return null;
  }
  if (textHash && hit.textHash !== textHash) return null;
  return hit;
}

export function clearBookmark(id: string): void {
  hydrate();
  if (!memory.delete(id)) return;
  persist();
}
