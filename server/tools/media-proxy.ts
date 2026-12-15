import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { deriveDataKey } from '../vault/index.ts';
import {
  LIMITS,
  IMAGE_TYPES,
  FAVICON_MAX_BYTES,
  FAVICON_HTML_BYTES,
  MediaError,
  isPublicAddress,
  imageUrl,
  faviconHost,
  annotateMedia,
  sniff,
  sniffFavicon,
  extractIconLinks,
} from './media-content.ts';
import type {
  CachedImage,
  LookupDone,
  MediaEntry,
  MediaImage,
  MediaProxyOptions,
  MediaTrust,
} from './media-content.ts';
export {
  LIMITS,
  IMAGE_TYPES,
  FAVICON_TYPES,
  MAX_SCANNED_TEXT,
  MediaError,
  isPublicAddress,
  imageUrl,
  faviconHost,
  hostOfUrl,
  videoOf,
  posterUrl,
  mediaUrls,
  linkHosts,
  returnedMediaUrls,
  annotateMedia,
  sniff,
  sniffFavicon,
} from './media-content.ts';
export type {
  AddressRecord,
  ResolveHost,
  LookupDone,
  TlsOptions,
  MediaImage,
} from './media-content.ts';

const defaultResolve = (hostname: string) => dnsLookup(hostname, { all: true, verbatim: true });

export function createMediaProxy({
  secret,
  resolve = defaultResolve,
  isPublic = isPublicAddress,
  tls = {},
  upstream = (url) => url,
  now = Date.now,
  limits = {},
  localImage = () => null,
}: MediaProxyOptions = {}) {
  const limit = { ...LIMITS, ...limits };
  const key =
    typeof secret === 'string' && secret.length >= 16
      ? deriveDataKey(secret, {
          salt: Buffer.from('botroom media proxy', 'utf8'),
          context: Buffer.from('botroom/media-proxy/v1 hmac-sha256', 'utf8'),
        })
      : randomBytes(32);
  const sign = (url: string) => createHmac('sha256', key).update(url).digest('base64url');
  const verify = (url: unknown, signature: unknown) => {
    if (typeof url !== 'string' || typeof signature !== 'string') return false;
    const a = Buffer.from(sign(url)),
      b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const signFavicon = (host: string) =>
    createHmac('sha256', key).update(`favicon:${host}`).digest('base64url');
  const verifyFavicon = (host: unknown, signature: unknown) => {
    if (typeof host !== 'string' || typeof signature !== 'string') return false;
    const a = Buffer.from(signFavicon(host)),
      b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const lookup = (
    hostname: string,
    options: { all?: boolean } | LookupDone,
    callback: LookupDone,
  ) => {
    const done = typeof options === 'function' ? options : callback;
    const all = typeof options === 'object' && options?.all;
    Promise.resolve(resolve(hostname))
      .then((records) => {
        const list = (Array.isArray(records) ? records : [records]).filter(
          (record) => record && isIP(record.address),
        );
        if (!list.length) throw Object.assign(new Error('No address.'), { code: 'ENOTFOUND' });
        if (list.some((record) => !isPublic(record.address)))
          throw Object.assign(new Error('That address is not on the public internet.'), {
            code: 'EBLOCKED',
          });
        const pinned = list.map((record) => ({
          address: record.address,
          family: isIP(record.address),
        }));
        if (all) done(null, pinned);
        else done(null, pinned[0]!.address, pinned[0]!.family);
      })
      .catch((error) => done(error));
  };
  const agent = new Agent({
    connect: { ...tls, lookup: lookup as LookupFunction, timeout: limit.timeoutMs },
    connections: 4,
  });

  const cache = new Map<string, CachedImage>();
  let cachedBytes = 0;
  const remember = (url: string, value: CachedImage) => {
    if (value.bytes.length > limit.cacheBytes / 4) return;
    cache.set(url, value);
    cachedBytes += value.bytes.length;
    for (const [oldest, entry] of cache) {
      if (cachedBytes <= limit.cacheBytes) break;
      cache.delete(oldest);
      cachedBytes -= entry.bytes.length;
    }
  };
  const recall = (url: string) => {
    const hit = cache.get(url);
    if (!hit) return null;
    cache.delete(url);
    if (hit.expires <= now()) {
      cachedBytes -= hit.bytes.length;
      return null;
    }
    cache.set(url, hit);
    return hit;
  };

  async function fetchOnce(
    href: string,
    signal: AbortSignal,
    accept = Object.keys(IMAGE_TYPES).join(','),
  ) {
    const url = new URL(href);
    if (url.protocol !== 'https:') throw new MediaError('Only https images are shown.', 400);
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
    if (isIP(host) && !isPublic(host))
      throw new MediaError('That image isn’t on the public internet.', 403);
    try {
      return await undiciFetch(href, {
        dispatcher: agent,
        redirect: 'manual',
        signal,
        headers: { accept, 'user-agent': 'Botroom image proxy' },
      });
    } catch (error) {
      const code =
        (error as { cause?: { code?: unknown }; code?: unknown } | null)?.cause?.code ??
        (error as { code?: unknown } | null)?.code;
      if (code === 'EBLOCKED')
        throw new MediaError('That image isn’t on the public internet.', 403);
      if (signal.aborted) throw new MediaError('The image took too long to load.', 504);
      throw new MediaError('Couldn’t reach the image.', 502);
    }
  }

  async function readCapped(
    body: AsyncIterable<Uint8Array> | null,
    maxBytes: number,
    signal: AbortSignal,
    truncate = false,
  ): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for await (const chunk of body ?? []) {
        if (length + chunk.length > maxBytes) {
          if (truncate) {
            chunks.push(chunk.subarray(0, maxBytes - length));
            break;
          }
          throw new MediaError('That image is too large to show.', 413);
        }
        length += chunk.length;
        chunks.push(chunk);
      }
    } catch (error) {
      if (error instanceof MediaError) throw error;
      if (signal.aborted) throw new MediaError('The image took too long to load.', 504);
      throw new MediaError('Couldn’t read the image.', 502);
    }
    return Buffer.concat(chunks);
  }

  async function load(href: string, invocationSignal?: AbortSignal): Promise<MediaImage> {
    const timeout = AbortSignal.timeout(limit.timeoutMs);
    const signal = invocationSignal ? AbortSignal.any([invocationSignal, timeout]) : timeout;
    let current = upstream(href);
    for (let hop = 0; ; hop++) {
      const response = await fetchOnce(current, signal);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        if (hop >= limit.maxRedirects)
          throw new MediaError('The image redirected too many times.', 502);
        const location = response.headers.get('location');
        let next: string;
        try {
          next = new URL(location ?? '', current).href;
        } catch {
          throw new MediaError('The image redirected somewhere invalid.', 502);
        }
        current = next;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new MediaError(
          'The image isn’t available.',
          response.status === 404 || response.status === 410 ? 404 : 502,
        );
      }
      const type = ((response.headers.get('content-type') ?? '').split(';')[0] as string)
        .trim()
        .toLowerCase();
      if (!Object.hasOwn(IMAGE_TYPES, type)) {
        await response.body?.cancel().catch(() => {});
        throw new MediaError('That isn’t a supported image (PNG, JPEG, WebP, GIF or AVIF).', 415);
      }
      const declared = Number(response.headers.get('content-length'));
      if (declared > limit.maxBytes) {
        await response.body?.cancel().catch(() => {});
        throw new MediaError('That image is too large to show.', 413);
      }
      const bytes = await readCapped(response.body, limit.maxBytes, signal);
      if (sniff(bytes) !== type)
        throw new MediaError('That isn’t a supported image (PNG, JPEG, WebP, GIF or AVIF).', 415);
      return { bytes, type };
    }
  }

  async function fetchFaviconCandidate(
    href: string,
    signal: AbortSignal,
  ): Promise<MediaImage | null> {
    let current = upstream(href);
    const accept =
      'image/x-icon,image/vnd.microsoft.icon,image/png,image/webp,image/gif,image/jpeg,image/avif,*/*;q=0.1';
    for (let hop = 0; ; hop++) {
      const response = await fetchOnce(current, signal, accept);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        if (hop >= limit.maxRedirects) return null;
        const location = response.headers.get('location');
        try {
          current = new URL(location ?? '', current).href;
        } catch {
          return null;
        }
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      const declared = Number(response.headers.get('content-length'));
      if (declared > FAVICON_MAX_BYTES) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      const bytes = await readCapped(response.body, FAVICON_MAX_BYTES, signal);
      const type = sniffFavicon(bytes);
      return type ? { bytes, type } : null;
    }
  }

  async function discoverFaviconUrls(host: string, signal: AbortSignal): Promise<string[]> {
    let current = upstream(`https://${host}/`);
    for (let hop = 0; ; hop++) {
      const response = await fetchOnce(
        current,
        signal,
        'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      );
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        if (hop >= limit.maxRedirects) return [];
        const location = response.headers.get('location');
        try {
          current = new URL(location ?? '', current).href;
        } catch {
          return [];
        }
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return [];
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.includes('html') && !contentType.includes('xml')) {
        await response.body?.cancel().catch(() => {});
        return [];
      }
      const bytes = await readCapped(response.body, FAVICON_HTML_BYTES, signal, true);
      await response.body?.cancel().catch(() => {});
      return extractIconLinks(bytes.toString('utf8'), current);
    }
  }

  async function loadFavicon(host: string, invocationSignal?: AbortSignal): Promise<MediaImage> {
    const timeout = AbortSignal.timeout(Math.min(limit.timeoutMs, 5000));
    const signal = invocationSignal ? AbortSignal.any([invocationSignal, timeout]) : timeout;
    const root = await fetchFaviconCandidate(`https://${host}/favicon.ico`, signal).catch(
      () => null,
    );
    if (root) return root;
    const links = await discoverFaviconUrls(host, signal).catch(() => []);
    for (const iconUrl of links) {
      const found = await fetchFaviconCandidate(iconUrl, signal).catch(() => null);
      if (found) return found;
    }
    throw new MediaError('No favicon is available for that site.', 404);
  }

  let active = 0;
  const waiting: ((value?: unknown) => void)[] = [];
  const slot = async () => {
    if (active >= limit.concurrent) await new Promise((resolve) => waiting.push(resolve));
    active++;
  };
  const release = () => {
    active--;
    waiting.shift()?.();
  };
  const failed = new Map<string, { error: unknown; expires: number }>();
  const runLimited = async (
    cacheKey: string,
    task: (signal?: AbortSignal) => Promise<MediaImage>,
    signal?: AbortSignal,
  ) => {
    const failure = failed.get(cacheKey);
    if (failure && failure.expires > now()) throw failure.error;
    await slot();
    try {
      signal?.throwIfAborted();
      return await task(signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      failed.delete(cacheKey);
      failed.set(cacheKey, { error, expires: now() + limit.failureMs });
      if (failed.size > limit.failures) failed.delete(failed.keys().next().value!);
      throw error;
    } finally {
      release();
    }
  };

  const inflight = new Map<string, Promise<CachedImage>>();
  return {
    sign,
    verify,
    signFavicon,
    verifyFavicon,
    annotate: <Entry extends MediaEntry>(
      entries: Entry[],
      trust: MediaTrust<Entry> | null = null,
    ) => annotateMedia(entries, sign, trust, signFavicon),
    async image(
      url: string,
      signature: string,
      { signal }: { signal?: AbortSignal } = {},
    ): Promise<MediaImage> {
      signal?.throwIfAborted();
      const href = imageUrl(url);
      if (!href || href !== url || !verify(url, signature))
        throw new MediaError('That image link isn’t valid.', 403);
      const local = localImage(href);
      if (local) return local;
      const hit = recall(href);
      if (hit) return hit;
      if (signal) return runLimited(href, (s) => load(href, s), signal);
      const running =
        inflight.get(href) ??
        runLimited(href, (s) => load(href, s))
          .then((value) => {
            const entry = { ...value, expires: now() + limit.cacheMs };
            remember(href, entry);
            return entry;
          })
          .finally(() => inflight.delete(href));
      inflight.set(href, running);
      return running;
    },
    async favicon(
      host: string,
      signature: string,
      { signal }: { signal?: AbortSignal } = {},
    ): Promise<MediaImage> {
      signal?.throwIfAborted();
      const clean = faviconHost(host);
      if (!clean || clean !== host || !verifyFavicon(clean, signature))
        throw new MediaError('That favicon link isn’t valid.', 403);
      const key = `favicon:${clean}`;
      const hit = recall(key);
      if (hit) return hit;
      if (signal) return runLimited(key, (s) => loadFavicon(clean, s), signal);
      const running =
        inflight.get(key) ??
        runLimited(key, (s) => loadFavicon(clean, s))
          .then((value) => {
            const entry = { ...value, expires: now() + limit.cacheMs * 6 };
            remember(key, entry);
            return entry;
          })
          .finally(() => inflight.delete(key));
      inflight.set(key, running);
      return running;
    },
    close: () => agent.close().catch(() => {}),
  };
}
