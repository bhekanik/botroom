import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { precompress } from '../../compression/vite-plugin';

const BIG = 'export const answer = () => "the quick brown fox jumps over the lazy dog";\n'.repeat(
  400,
);

function dist() {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-compression-'));
  mkdirSync(join(dir, 'assets'));
  mkdirSync(join(dir, 'icons'));
  const files: Record<string, string | Buffer> = {
    'index.html': `<!doctype html><div id="root"></div>${'<!-- pad -->'.repeat(300)}`,
    'sw.js': BIG,
    'manifest.webmanifest': JSON.stringify({ name: 'x'.repeat(2000) }),
    'assets/index-abc.js': BIG,
    'assets/index-abc.css': `body{color:red}\n`.repeat(300),
    'assets/logo-abc.svg': `<svg>${'<path d="M0 0"/>'.repeat(200)}</svg>`,
    'assets/tiny-abc.js': '1',
    'assets/font-abc.woff2': Buffer.alloc(4000, 7),
    'icons/icon-192.png': Buffer.alloc(4000, 7),
  };
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

describe('the compressed copies the build writes', () => {
  it('writes a .br and a .gz beside every text file, each decoding to exactly the file, and leaves fonts, images and files that would not shrink alone', async () => {
    const dir = dist();
    const written = await precompress(dir);
    for (const name of [
      'index.html',
      'sw.js',
      'manifest.webmanifest',
      'assets/index-abc.js',
      'assets/index-abc.css',
      'assets/logo-abc.svg',
    ]) {
      const body = readFileSync(join(dir, name));
      expect(written).toContain(join(dir, `${name}.br`));
      expect(brotliDecompressSync(readFileSync(join(dir, `${name}.br`))).equals(body), name).toBe(
        true,
      );
      expect(gunzipSync(readFileSync(join(dir, `${name}.gz`))).equals(body), name).toBe(true);
    }
    for (const name of ['assets/font-abc.woff2', 'icons/icon-192.png', 'assets/tiny-abc.js']) {
      expect(existsSync(join(dir, `${name}.br`)), name).toBe(false);
      expect(existsSync(join(dir, `${name}.gz`)), name).toBe(false);
    }
  });

  it('uses changed source bytes even when an older version is cached', async () => {
    const dir = dist();
    const cacheDir = join(dir, 'cache');
    const files = ['assets/index-abc.js'];
    await precompress(dir, { cacheDir, files });
    const earlier = readdirSync(cacheDir);
    expect(earlier.length).toBeGreaterThan(0);
    const changed = BIG.replaceAll('answer', 'changed');
    writeFileSync(join(dir, files[0]!), changed);
    await precompress(dir, { cacheDir, files });
    expect(brotliDecompressSync(readFileSync(join(dir, `${files[0]}.br`))).toString()).toBe(
      changed,
    );
    expect(gunzipSync(readFileSync(join(dir, `${files[0]}.gz`))).toString()).toBe(changed);
    const kept = readdirSync(cacheDir);
    expect(kept.filter((name) => earlier.includes(name))).toEqual([]);
    expect(kept.length).toBeGreaterThan(0);
    for (const name of kept) {
      const decode = name.endsWith('.br') ? brotliDecompressSync : gunzipSync;
      expect(decode(readFileSync(join(cacheDir, name))).toString(), name).toBe(changed);
    }
  });
});
