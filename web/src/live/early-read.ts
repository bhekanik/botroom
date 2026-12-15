import { readAccountEpoch } from '@/data';

const MAX_AGE_MS = 30_000;

type EarlyRead = { path: string; started: number; epoch?: string | null; read: Promise<unknown> };

declare global {
  interface Window {
    __botroomEarlyRead?: EarlyRead;
  }
}

export function dropEarlyRead() {
  delete window.__botroomEarlyRead;
}

export function takeEarlyRead(path: string, now = Date.now()): EarlyRead | null {
  const early = window.__botroomEarlyRead;
  if (!early) return null;
  if (now - early.started > MAX_AGE_MS) {
    delete window.__botroomEarlyRead;
    return null;
  }
  if (early.path !== path) return null;
  delete window.__botroomEarlyRead;
  return (early.epoch ?? null) === readAccountEpoch() ? early : null;
}
