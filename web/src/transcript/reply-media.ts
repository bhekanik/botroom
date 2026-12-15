export type MediaSignatures = Readonly<Record<string, string>>;
export type Video = { provider: 'youtube' | 'vimeo'; id: string };

export type ImageSlot = {
  kind: 'image';
  url: string | null;
  alt: string;
  caption: string | null;
  signature: string | null;
  src: string | null;
  download: string | null;
};
export type VideoSlot = {
  kind: 'video';
  video: Video;
  url: string;
  title: string | null;
  poster: string | null;
};
export type MediaSlot = ImageSlot | VideoSlot;

const URL_CHARS = 2048;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export function imageUrl(raw: string): string | null {
  if (raw.length > URL_CHARS) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  url.hash = '';
  return url.href.length > URL_CHARS ? null : url.href;
}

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
        : ['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')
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

export const posterUrl = (video: Video): string | null =>
  video.provider === 'youtube' ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : null;

export const providerName = (video: Video): string =>
  video.provider === 'youtube' ? 'YouTube' : 'Vimeo';

export function signatureOf(url: string | null, media: MediaSignatures | undefined): string | null {
  if (!url || !media || !Object.hasOwn(media, url)) return null;
  const signature = media[url];
  return typeof signature === 'string' && signature ? signature : null;
}
export function proxied(
  url: string | null,
  media: MediaSignatures | undefined,
  download = false,
): string | null {
  const signature = signatureOf(url, media);
  if (!url || !signature) return null;
  return `/api/v1/media/image?${new URLSearchParams({ u: url, s: signature, ...(download ? { dl: '1' } : {}) }).toString()}`;
}

function linkable(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function imageSlot(
  rawUrl: string,
  alt: string,
  caption: string | null,
  media: MediaSignatures | undefined,
): ImageSlot {
  const url = imageUrl(rawUrl);
  return {
    kind: 'image',
    url: url ?? linkable(rawUrl),
    alt: alt.trim(),
    caption: caption?.trim() || null,
    signature: signatureOf(url, media),
    src: proxied(url, media),
    download: proxied(url, media, true),
  };
}

export type FaviconSlot = { host: string; src: string };

export function faviconSrc(raw: string, favicons: MediaSignatures | undefined): FaviconSlot | null {
  if (!favicons) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password)
    return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !Object.hasOwn(favicons, host)) return null;
  const signature = favicons[host];
  if (typeof signature !== 'string' || !signature) return null;
  return {
    host,
    src: `/api/v1/media/favicon?${new URLSearchParams({ h: host, s: signature }).toString()}`,
  };
}

export function videoSlot(
  url: string,
  video: Video,
  title: string | null,
  media: MediaSignatures | undefined,
): VideoSlot {
  const clean = title?.trim() ?? '';
  return {
    kind: 'video',
    video,
    url,
    title: clean && clean !== url && !/^https?:\/\//.test(clean) ? clean : null,
    poster: proxied(posterUrl(video), media),
  };
}
