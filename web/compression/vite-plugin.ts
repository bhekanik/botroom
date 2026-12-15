import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompressSync, constants, gunzipSync, gzip } from 'node:zlib';
import type { Plugin } from 'vite';

const COMPRESSIBLE = /\.(js|css|svg|json|html|webmanifest)$/;

const brotli = promisify(brotliCompress),
  gzipped = promisify(gzip);

type CompressionOptions = { cacheDir?: string; files?: string[] };

async function encode(body: Buffer, suffix: '.br' | '.gz', cached?: string): Promise<Buffer> {
  if (cached) {
    try {
      const encoded = readFileSync(cached);
      const options = { maxOutputLength: Math.max(1, body.length) };
      const decoded =
        suffix === '.br' ? brotliDecompressSync(encoded, options) : gunzipSync(encoded, options);
      if (decoded.equals(body)) return encoded;
    } catch {}
  }
  const encoded =
    suffix === '.br'
      ? await brotli(body, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 11,
            [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
          },
        })
      : await gzipped(body, { level: 9 });
  if (cached) {
    try {
      mkdirSync(dirname(cached), { recursive: true });
      const temporary = `${cached}.${process.pid}.tmp`;
      writeFileSync(temporary, encoded);
      renameSync(temporary, cached);
    } catch {}
  }
  return encoded;
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

export async function precompress(
  outDir: string,
  { cacheDir, files }: CompressionOptions = {},
): Promise<string[]> {
  const written: string[] = [];
  const active = new Set<string>();
  await Promise.all(
    (files ? files.map((file) => join(outDir, file)) : filesUnder(outDir))
      .filter((file) => COMPRESSIBLE.test(file))
      .map(async (file) => {
        const body = readFileSync(file);
        const key = createHash('sha256')
          .update(`br11-gz9-${process.versions.zlib}-${process.versions.brotli}\0`)
          .update(body)
          .digest('hex');
        active.add(key + '.br');
        active.add(key + '.gz');
        const [br, gz] = await Promise.all([
          encode(body, '.br', cacheDir ? join(cacheDir, key + '.br') : undefined),
          encode(body, '.gz', cacheDir ? join(cacheDir, key + '.gz') : undefined),
        ]);
        for (const [suffix, encoded] of [
          ['.br', br],
          ['.gz', gz],
        ] as const) {
          if (encoded.length >= body.length) continue;
          writeFileSync(file + suffix, encoded);
          written.push(file + suffix);
        }
      }),
  );
  if (cacheDir) {
    try {
      for (const name of readdirSync(cacheDir)) {
        if (/^[a-f0-9]{64}\.(br|gz)$/.test(name) && !active.has(name)) rmSync(join(cacheDir, name));
      }
    } catch {}
  }
  return written.sort();
}

export function compression({ emittedOnly = false }: { emittedOnly?: boolean } = {}): Plugin {
  let outDir = '';
  let cacheDir = '';
  const emitted = new Set<string>();
  return {
    name: 'botroom-compression',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      const cacheRoot =
        process.env.BOTROOM_COMPRESSION_CACHE_DIR ??
        resolve(config.root, config.cacheDir, 'compression');
      cacheDir = join(cacheRoot, emittedOnly ? 'shell' : 'app');
    },
    buildStart() {
      emitted.clear();
    },
    writeBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) emitted.add(name);
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        const options: CompressionOptions = { cacheDir };
        if (emittedOnly) options.files = [...emitted];
        await precompress(outDir, options);
      },
    },
  };
}
