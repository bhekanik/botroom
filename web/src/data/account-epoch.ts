export const ACCOUNT_EPOCH_KEY = 'botroom-cache-epoch';

const SESSION_PATH = /\/(?:sign-in|sign-up|sign-out|register|verify-authentication)(?:\/|$)/;
const listeners = new Set<(epoch: string) => void>();

export function readAccountEpoch(): string | null | undefined {
  try {
    return localStorage.getItem(ACCOUNT_EPOCH_KEY);
  } catch {
    return undefined;
  }
}

export function cardDismissalKey(chatId: string, id: string) {
  return JSON.stringify([readAccountEpoch(), chatId, id]);
}

export function changesSession(url: string | URL): boolean {
  return SESSION_PATH.test(new URL(url, 'http://botroom.invalid').pathname);
}

export function onAccountChanged(listener: (epoch: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function accountChanged(): string {
  const next = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    localStorage.setItem(ACCOUNT_EPOCH_KEY, next);
  } catch {}
  for (const listener of listeners) listener(next);
  return next;
}
