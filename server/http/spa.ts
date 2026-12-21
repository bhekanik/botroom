import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

type ContentTypes = Readonly<Record<string, string | undefined>> & { '.html': string };
type HeaderValue = string | string[] | undefined;
type Coding = 'br' | 'gzip';
type Decode = (encoded: Buffer, options: { maxOutputLength: number }) => Buffer;
type EncodedForms = Partial<Record<Coding, Buffer>>;
type WebFile = { body: Buffer; type: string; immutable: boolean; encoded?: EncodedForms };
export type WebDist = {
  index: Buffer;
  indexEncoded: EncodedForms | undefined;
  files: Map<string, WebFile>;
};
export type WebResponse = {
  writeHead(status: number, headers: Record<string, string | number>): void;
  end(body?: Buffer | string): void;
};

const TYPES: ContentTypes = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.html': 'text/html; charset=utf-8',
};
export const SPA_ROUTES = [
  /^\/$/,
  /^\/sign-in$/,
  /^\/app-sign-in$/,
  /^\/needs-you$/,
  /^\/search$/,
  /^\/doctor$/,
  /^\/logs$/,
  /^\/g\/[^/]+$/,
  /^\/b\/[^/]+$/,
  /^\/b\/[^/]+\/chats$/,
  /^\/b\/[^/]+\/c\/[^/]+$/,
];
export const isSpaRoute = (pathname: string): boolean =>
  SPA_ROUTES.some((route) => route.test(pathname));
const ROOT_FILES = new Set([
  '/theme-init.js',
  '/early-state.js',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/sw.js',
  '/offline.html',
  '/offline.css',
  '/offline.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/vad/vad.worklet.bundle.min.js',
  '/vad/silero_vad_v5.onnx',
  '/vad/ort-wasm-simd-threaded.wasm',
  '/vad/ort-wasm-simd-threaded.mjs',
]);

const COMPRESSIBLE = new Set(['.js', '.css', '.svg', '.json', '.html', '.webmanifest']);
const MAX_ACCEPT_ENCODING = 1024;
const CODINGS: readonly (readonly [Coding, string, Decode])[] = [
  ['br', '.br', brotliDecompressSync],
  ['gzip', '.gz', gunzipSync],
];

function precompressed(file: string, body: Buffer, ignored: string[]) {
  const variants: EncodedForms = {};
  for (const [coding, suffix, decode] of CODINGS) {
    if (!existsSync(file + suffix)) continue;
    const encoded = readFileSync(file + suffix);
    let decoded: Buffer | null = null;
    if (encoded.length < body.length)
      try {
        decoded = decode(encoded, { maxOutputLength: body.length });
      } catch {
        decoded = null;
      }
    if (decoded?.equals(body)) variants[coding] = encoded;
    else ignored.push(file + suffix);
  }
  return variants;
}
const entry = (
  file: string,
  body: Buffer,
  type: string,
  immutable: boolean,
  ignored: string[],
): WebFile => {
  const extension = file.slice(file.lastIndexOf('.'));
  return COMPRESSIBLE.has(extension)
    ? { body, type, immutable, encoded: precompressed(file, body, ignored) }
    : { body, type, immutable };
};

export function pickEncoding(header: HeaderValue, held: EncodedForms): Coding | null {
  if (typeof header !== 'string' || !header || header.length > MAX_ACCEPT_ENCODING) return null;
  const q = new Map<string, number>();
  for (const part of header.split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';') as [string, ...string[]];
    const weight = params.map((p) => /^\s*q\s*=\s*(\d(?:\.\d{0,3})?)\s*$/.exec(p)).find(Boolean);
    q.set(name.trim(), weight ? Number(weight[1]) : 1);
  }
  let best: Coding | null = null,
    bestQ = 0;
  for (const coding of ['br', 'gzip'] as const) {
    if (!held[coding]) continue;
    const weight = q.get(coding) ?? q.get('*') ?? 0;
    if (weight > bestQ) {
      best = coding;
      bestQ = weight;
    }
  }
  return best;
}

export function loadWebDist(dir: string): WebDist | null {
  const indexPath = join(dir, 'index.html');
  if (!existsSync(indexPath)) return null;
  const files = new Map<string, WebFile>(),
    ignored: string[] = [];
  const load = (file: string, type: string, immutable: boolean) =>
    entry(file, readFileSync(file), type, immutable, ignored);
  const assetsDir = join(dir, 'assets');
  if (existsSync(assetsDir)) {
    for (const name of readdirSync(assetsDir)) {
      const type = TYPES[name.slice(name.lastIndexOf('.'))];
      if (type) files.set(`/assets/${name}`, load(join(assetsDir, name), type, true));
    }
  }
  for (const path of ROOT_FILES) {
    const file = join(dir, path.slice(1));
    if (existsSync(file))
      files.set(path, load(file, TYPES[path.slice(path.lastIndexOf('.'))] as string, false));
  }
  const index = load(indexPath, TYPES['.html'], false);
  if (ignored.length)
    console.warn(
      `[web] ignoring ${ignored.length} precompressed file(s) that do not match their source; serving those raw: ${ignored.map((file) => file.slice(dir.length)).join(', ')}`,
    );
  return { index: index.body, indexEncoded: index.encoded, files };
}

export const MISSING_BUILD =
  'Botroom’s interface isn’t built. Run: npm run setup (or cd web && npm ci --ignore-scripts && npm run build), then restart the server.\n';

function wantsNotFoundPage(pathname: string, accept: HeaderValue): boolean {
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/assets/'))
    return false;
  return typeof accept === 'string' && /(^|,)\s*text\/html\s*(;|,|$)/i.test(accept);
}

export function serveWeb(
  web: WebDist | null,
  method: string | undefined,
  pathname: string,
  res: WebResponse,
  accept: HeaderValue = '',
  acceptEncoding?: HeaderValue,
): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (!web) {
    if (!isSpaRoute(pathname)) return false;
    res.writeHead(503, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(method === 'HEAD' ? undefined : MISSING_BUILD);
    return true;
  }
  const reply = (
    headers: Record<string, string>,
    body: Buffer,
    encoded: EncodedForms | undefined,
    status = 200,
  ) => {
    const coding = encoded ? pickEncoding(acceptEncoding, encoded) : null;
    const sent = coding ? encoded![coding]! : body;
    res.writeHead(status, {
      ...headers,
      ...(encoded ? { Vary: 'Accept-Encoding' } : {}),
      ...(coding ? { 'Content-Encoding': coding } : {}),
      'Content-Length': sent.length,
    });
    res.end(method === 'HEAD' ? undefined : sent);
  };
  const file = web.files.get(pathname);
  if (file) {
    reply(
      {
        'Content-Type': file.type,
        'Cache-Control': file.immutable ? 'public, max-age=31536000, immutable' : 'no-store',
      },
      file.body,
      file.encoded,
    );
    return true;
  }
  if (isSpaRoute(pathname)) {
    reply(
      { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      web.index,
      web.indexEncoded,
    );
    return true;
  }
  if (wantsNotFoundPage(pathname, accept)) {
    reply(
      { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      web.index,
      web.indexEncoded,
      404,
    );
    return true;
  }
  return false;
}
