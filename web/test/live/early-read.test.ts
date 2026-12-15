import { afterEach, describe, expect, it } from 'vitest';
import { takeEarlyRead } from '@/live/early-read';

const early = (path: string, started: number) => ({
  path,
  started,
  read: Promise.resolve({}),
});

afterEach(() => {
  delete window.__botroomEarlyRead;
});

describe('takeEarlyRead', () => {
  it('hands the read over once, for the same address only', () => {
    window.__botroomEarlyRead = early('/api/v1/workspace?chat=a', 1_000);
    expect(takeEarlyRead('/api/v1/workspace', 1_500)).toBeNull();
    expect(takeEarlyRead('/api/v1/workspace?chat=a', 1_500)?.started).toBe(1_000);
    expect(takeEarlyRead('/api/v1/workspace?chat=a', 1_500)).toBeNull();
  });

  it('drops a read started before a sign-out in another tab', () => {
    localStorage.setItem('botroom-cache-epoch', 'before');
    window.__botroomEarlyRead = { ...early('/api/v1/workspace', 1_000), epoch: 'before' };
    localStorage.setItem('botroom-cache-epoch', 'after');
    expect(takeEarlyRead('/api/v1/workspace', 1_500)).toBeNull();
    expect(window.__botroomEarlyRead).toBeUndefined();
    localStorage.removeItem('botroom-cache-epoch');
  });

  it('drops a read the page never asked for', () => {
    window.__botroomEarlyRead = early('/api/v1/workspace', 1_000);
    expect(takeEarlyRead('/api/v1/workspace', 40_000)).toBeNull();
    expect(window.__botroomEarlyRead).toBeUndefined();
  });
});
