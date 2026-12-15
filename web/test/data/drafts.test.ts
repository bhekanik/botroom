import { expect, test } from 'vitest';
import { DRAFTS_STORAGE_KEY, DraftStore } from '@/data/drafts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    },
  };
}

test('a reload restores the drafts of the same account', () => {
  const { storage } = memoryStorage();
  const before = new DraftStore(() => storage);
  before.setContext('account:sam');
  before.set('composer:chat-1', 'Half a sentence');
  const after = new DraftStore(() => storage);
  expect(after.get('composer:chat-1')).toBe('');
  after.setContext('account:sam');
  expect(after.get('composer:chat-1')).toBe('Half a sentence');
});

test('another account gets nothing, and the stored drafts are gone', () => {
  const { storage, map } = memoryStorage();
  const before = new DraftStore(() => storage);
  before.setContext('account:sam');
  before.set('composer:chat-1', 'Private words');
  const after = new DraftStore(() => storage);
  after.setContext('account:naledi');
  expect(after.get('composer:chat-1')).toBe('');
  expect(map.has(DRAFTS_STORAGE_KEY)).toBe(false);
  const live = new DraftStore(() => storage);
  live.setContext('account:sam');
  live.set('composer:chat-1', 'Mine');
  expect(live.setContext('account:naledi')).toBe(true);
  expect(live.get('composer:chat-1')).toBe('');
  expect(JSON.parse(map.get(DRAFTS_STORAGE_KEY) ?? 'null')).toBeNull();
});

test('signing out clears memory and storage', () => {
  const { storage, map } = memoryStorage();
  const store = new DraftStore(() => storage);
  store.setContext('account:sam');
  store.set('composer:chat-1', 'Gone after sign-out');
  store.clear();
  expect(store.get('composer:chat-1')).toBe('');
  expect(map.size).toBe(0);
  const next = new DraftStore(() => storage);
  next.setContext('account:sam');
  expect(next.get('composer:chat-1')).toBe('');
});
