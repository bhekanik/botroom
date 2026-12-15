import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';

const FIXED_PRECACHE = [
  '/offline.html',
  '/offline.css',
  '/offline.js',
  '/favicon.svg',
  '/icons/icon-192.png',
];

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

export function renderServiceWorker(template: string, buildId: string, precache: string[]): string {
  const marker = /\/\*__PRECACHE__\*\/\s*\[\]/;
  if (!template.includes('__BUILD_ID__'))
    throw new Error('The service worker template needs __BUILD_ID__.');
  if (!marker.test(template))
    throw new Error('The service worker template needs an empty __PRECACHE__ array.');
  return template
    .replace('__BUILD_ID__', () => buildId)
    .replace(marker, () => JSON.stringify(precache));
}

export function buildServiceWorker(
  outDir: string,
  template: string,
): { source: string; buildId: string; precache: string[] } {
  const files = filesUnder(outDir)
    .map((file) => relative(outDir, file).split(sep).join('/'))
    .filter((name) => name !== 'sw.js')
    .sort();
  const hash = createHash('sha256');
  for (const name of files)
    hash
      .update(name)
      .update('\0')
      .update(readFileSync(join(outDir, name)))
      .update('\0');
  const buildId = hash.digest('hex').slice(0, 12);
  const hashed = files
    .filter((name) => /^assets\/[^/]+\.(js|css)$/.test(name))
    .map((name) => `/${name}`);
  const precache = [...FIXED_PRECACHE, ...hashed];
  const source = renderServiceWorker(template, buildId, precache);
  return { source, buildId, precache };
}

export function pwa(): Plugin {
  let outDir = '';
  return {
    name: 'botroom-pwa',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const template = readFileSync(join(import.meta.dirname, 'sw.js'), 'utf8');
      writeFileSync(join(outDir, 'sw.js'), buildServiceWorker(outDir, template).source);
    },
  };
}
