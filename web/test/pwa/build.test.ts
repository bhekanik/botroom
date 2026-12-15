import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServiceWorker } from '../../pwa/vite-plugin';

const TEMPLATE = readFileSync(join(import.meta.dirname, '..', '..', 'pwa', 'sw.js'), 'utf8');

function dist(extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-pwa-'));
  mkdirSync(join(dir, 'assets'));
  mkdirSync(join(dir, 'icons'));
  const files: Record<string, string> = {
    'index.html': '<div id="root"></div>',
    'offline.html': 'offline',
    'offline.css': 'x',
    'favicon.svg': '<svg/>',
    'icons/icon-192.png': 'png',
    'assets/index-abc.js': 'js',
    'assets/index-abc.css': 'css',
    'assets/font-abc.woff2': 'font',
    'sw.js': 'stale worker',
    ...extra,
  };
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

describe('the generated worker', () => {
  it('precaches the offline page and the hashed JS and CSS, never the page shell, and gets a new build id when a served file changes', () => {
    const { precache, buildId } = buildServiceWorker(dist(), TEMPLATE);
    expect(precache).toEqual([
      '/offline.html',
      '/offline.css',
      '/offline.js',
      '/favicon.svg',
      '/icons/icon-192.png',
      '/assets/index-abc.css',
      '/assets/index-abc.js',
    ]);
    expect(buildServiceWorker(dist(), TEMPLATE).buildId).toBe(buildId);
    expect(
      buildServiceWorker(dist({ 'assets/index-abc.js': 'changed' }), TEMPLATE).buildId,
    ).not.toBe(buildId);
  });
});
