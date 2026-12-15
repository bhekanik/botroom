import { BlockList, isIP } from 'node:net';
import type { buildConnector } from 'undici';

export type AddressRecord = { address: string; family?: number };
export type ResolveHost = (
  hostname: string,
) => AddressRecord | AddressRecord[] | Promise<AddressRecord | AddressRecord[]>;
export type LookupDone = (
  error: Error | null,
  address?: string | { address: string; family: number }[],
  family?: number,
) => void;
export type TlsOptions = buildConnector.BuildOptions;
type Video = { provider: 'youtube' | 'vimeo'; id: string };
export type MediaImage = { bytes: Buffer; type: string };
export type CachedImage = MediaImage & { expires: number };
export type MediaEntry = { model?: ({ role?: unknown; content?: unknown } | null)[] | null };
type SignUrl = (url: string) => string;
export type MediaTrust<Entry> = {
  marked(entry: Entry): unknown;
  returned(entry: Entry): Iterable<string> & { has(url: string): boolean };
};
export type MediaProxyOptions = {
  secret?: unknown;
  resolve?: ResolveHost;
  isPublic?: (address: string) => boolean;
  tls?: TlsOptions;
  upstream?: (url: string) => string;
  now?: () => number;
  limits?: Partial<typeof LIMITS>;
  localImage?: (href: string) => MediaImage | null;
};

export const LIMITS = Object.freeze({
  maxBytes: 10 * 1024 * 1024,
  timeoutMs: 8000,
  maxRedirects: 3,
  urlChars: 2048,
  cacheMs: 10 * 60_000,
  cacheBytes: 48 * 1024 * 1024,
  perEntry: 24,
  concurrent: 6,
  failureMs: 60_000,
  failures: 500,
});
export const IMAGE_TYPES = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
});
export const FAVICON_TYPES = Object.freeze({ ...IMAGE_TYPES, 'image/x-icon': 'ico' });
export const FAVICON_MAX_BYTES = 256 * 1024;
export const FAVICON_HTML_BYTES = 48 * 1024;
const FAVICON_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export class MediaError extends Error {
  declare status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const BLOCKED_V4 = new BlockList(),
  BLOCKED_V6 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  BLOCKED_V4.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  BLOCKED_V6.addSubnet(net, bits, 'ipv6');
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !BLOCKED_V4.check(address, 'ipv4');
  if (family === 6) return GLOBAL_V6.check(address, 'ipv6') && !BLOCKED_V6.check(address, 'ipv6');
  return false;
}

export function imageUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > LIMITS.urlChars) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  url.hash = '';
  return url.href.length > LIMITS.urlChars ? null : url.href;
}

export function faviconHost(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const host = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253 || isIP(host) !== 0) return null;
  return FAVICON_HOST_RE.test(host) ? host : null;
}

export function hostOfUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > LIMITS.urlChars) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password)
    return null;
  return faviconHost(url.hostname);
}

const canonicalHost = (host: string) => host.replace(/^www\./, '');

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
export function videoOf(raw: string): Video | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be')
    return YOUTUBE_ID.test(parts[0] ?? '') ? { provider: 'youtube', id: parts[0]! } : null;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    const id =
      parts[0] === 'watch'
        ? url.searchParams.get('v')
        : ['shorts', 'embed', 'live', 'v'].includes(parts[0] as string)
          ? parts[1]
          : null;
    return id && YOUTUBE_ID.test(id) ? { provider: 'youtube', id } : null;
  }
  if (host === 'vimeo.com' && /^\d{1,12}$/.test(parts[0] ?? ''))
    return { provider: 'vimeo', id: parts[0]! };
  if (host === 'player.vimeo.com' && parts[0] === 'video' && /^\d{1,12}$/.test(parts[1] ?? ''))
    return { provider: 'vimeo', id: parts[1]! };
  return null;
}
export const posterUrl = (video: Video) =>
  video.provider === 'youtube' ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : null;

const IMAGE_MARKDOWN =
  /!\[[^\]\n]{0,500}\]\(\s*<?([^\s<>()]{1,2048})>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const LINK_MARKDOWN =
  /(?<!!)\[[^\]\n]{0,500}\]\(\s*<?([^\s<>()]{1,2048})>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const BARE_URL = /https?:\/\/[^\s<>"'`()[\]]{1,2048}/g;

export const MAX_SCANNED_TEXT = 64 * 1024;

export function mediaUrls(text: string | null | undefined) {
  const out = new Set<string>();
  if (typeof text !== 'string' || !text) return out;
  if (text.length > MAX_SCANNED_TEXT) text = text.slice(0, MAX_SCANNED_TEXT);
  for (const match of text.matchAll(IMAGE_MARKDOWN)) {
    const url = imageUrl(match[1]);
    if (url) out.add(url);
  }
  for (const match of text.matchAll(BARE_URL)) {
    const video = videoOf(match[0].replace(/[.,;:!?*_~]+$/, ''));
    const poster = video && posterUrl(video);
    if (poster) out.add(poster);
  }
  return out;
}

export function linkHosts(text: string | null | undefined) {
  const out = new Set<string>();
  if (typeof text !== 'string' || !text) return out;
  if (text.length > MAX_SCANNED_TEXT) text = text.slice(0, MAX_SCANNED_TEXT);
  const withoutImages = text.replace(IMAGE_MARKDOWN, ' ');
  for (const match of withoutImages.matchAll(LINK_MARKDOWN)) {
    const host = hostOfUrl(match[1]);
    if (host) out.add(host);
  }
  for (const match of withoutImages.matchAll(BARE_URL)) {
    const host = hostOfUrl(match[0].replace(/[.,;:!?*_~]+$/, ''));
    if (host) out.add(host);
  }
  return out;
}

const RETURNED_URL = /https?:\/\/[^\s<>"'`()[\]\\]{1,2048}/g;

export function returnedMediaUrls(text: unknown) {
  const out = new Set<string>();
  if (typeof text !== 'string' || !text) return out;
  for (const match of text.matchAll(RETURNED_URL)) {
    for (const raw of new Set([match[0], match[0].replace(/[.,;:!?*_~]+$/, '')])) {
      const url = imageUrl(raw);
      if (url) out.add(url);
      const video = videoOf(raw),
        poster = video && posterUrl(video);
      if (poster) out.add(poster);
    }
  }
  return out;
}

export function annotateMedia<Entry extends MediaEntry>(
  entries: Entry[],
  sign: SignUrl | null | undefined,
  trust: MediaTrust<Entry> | null = null,
  signFavicon: SignUrl | null = null,
): (Entry & { media?: Record<string, string>; favicons?: Record<string, string> })[] {
  if (typeof sign !== 'function') return entries;
  return entries.map((entry) => {
    const urls = new Set<string>();
    const hosts = new Set<string>();
    for (const message of entry.model ?? []) {
      if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue;
      for (const part of message.content) {
        if (part?.type !== 'text') continue;
        for (const url of mediaUrls(part.text)) urls.add(url);
        if (typeof signFavicon === 'function')
          for (const host of linkHosts(part.text)) hosts.add(host);
      }
    }
    if ((urls.size || hosts.size) && trust?.marked(entry)) {
      const returned = trust.returned(entry);
      for (const url of urls) if (!returned.has(url)) urls.delete(url);
      if (hosts.size) {
        const allowedHosts = new Set<string>();
        for (const url of returned) {
          const host = hostOfUrl(url);
          if (host) allowedHosts.add(canonicalHost(host));
        }
        for (const host of hosts) if (!allowedHosts.has(canonicalHost(host))) hosts.delete(host);
      }
    }
    if (!urls.size && !hosts.size) return entry;
    const extra: { media?: Record<string, string>; favicons?: Record<string, string> } = {};
    if (urls.size) {
      const media: Record<string, string> = Object.create(null);
      for (const url of [...urls].slice(0, LIMITS.perEntry)) media[url] = sign(url);
      extra.media = { ...media };
    }
    if (hosts.size && typeof signFavicon === 'function') {
      const favicons: Record<string, string> = Object.create(null);
      for (const host of [...hosts].slice(0, LIMITS.perEntry)) favicons[host] = signFavicon(host);
      extra.favicons = { ...favicons };
    }
    return { ...entry, ...extra };
  });
}

export function sniff(bytes: Buffer) {
  const at = (offset: number, ...values: number[]) =>
    values.every((value, i) => bytes[offset + i] === value);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (
    at(4, 0x66, 0x74, 0x79, 0x70) &&
    ['avif', 'avis'].includes(bytes.subarray(8, 12).toString('latin1'))
  )
    return 'image/avif';
  return null;
}

export function sniffFavicon(bytes: Buffer) {
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    bytes[3] === 0x00
  )
    return 'image/x-icon';
  return sniff(bytes);
}

const LINK_TAG_RE = /<link\b[^>]{1,1000}>/gi;
const ATTR_RE = /([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

export function extractIconLinks(html: string, baseUrl: string): string[] {
  const primary: string[] = [];
  const fallback: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(LINK_TAG_RE)) {
    const attrs: Record<string, string> = Object.create(null);
    for (const attr of match[0].matchAll(ATTR_RE)) {
      const name = attr[1]!.toLowerCase();
      attrs[name] = (attr[2] ?? attr[3] ?? attr[4] ?? '').trim();
    }
    const rel = (attrs.rel ?? '').toLowerCase();
    const href = attrs.href ?? '';
    if (!href || !rel || rel.includes('mask-icon')) continue;
    const tokens = rel.split(/\s+/);
    const isIcon = tokens.includes('icon');
    const isTouch =
      tokens.includes('apple-touch-icon') || tokens.includes('apple-touch-icon-precomposed');
    if (!isIcon && !isTouch) continue;
    if (/^data:/i.test(href) || /\.svg(?:[?#]|$)/i.test(href)) continue;
    if ((attrs.type ?? '').toLowerCase().includes('svg')) continue;
    let resolved: string;
    try {
      const url = new URL(href, baseUrl);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      url.hash = '';
      resolved = url.href;
    } catch {
      continue;
    }
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    if (isIcon) primary.push(resolved);
    else fallback.push(resolved);
  }
  return [...primary, ...fallback].slice(0, 3);
}
