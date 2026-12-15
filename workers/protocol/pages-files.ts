export const PAGE_BUNDLE = Object.freeze({
  bytes: 25 * 1024 * 1024,
  files: 200,
  pathChars: 160,
  depth: 12,
  entriesSeen: 5000,
});

const TYPES = Object.freeze({
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  txt: 'text/plain',
  csv: 'text/csv',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
});
type PageExtension = keyof typeof TYPES;
export type PageMediaType = (typeof TYPES)[PageExtension];
const extensionOf: (path: string) => string = (path) => {
  const name = path.slice(path.lastIndexOf('/') + 1),
    dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

export const pageFileType: (path: string) => PageMediaType | null = (path) =>
  Object.hasOwn(TYPES, extensionOf(path)) ? TYPES[extensionOf(path) as PageExtension] : null;
export const isPageText: (type: string) => boolean = (type) =>
  type.startsWith('text/') || type === 'application/json' || type === 'image/svg+xml';

export function pagePathProblem(path: unknown): string | null {
  if (typeof path !== 'string' || !path || path.length > PAGE_BUNDLE.pathChars)
    return `A file path is longer than ${PAGE_BUNDLE.pathChars} characters.`;
  if (/[\0\\]/.test(path) || path.startsWith('/'))
    return `“${path.slice(0, 80)}” is not a path inside the folder.`;
  for (const segment of path.split('/')) {
    if (segment === '..' || segment === '.' || segment === '')
      return `“${path}” has a “..” or an empty part. A page holds only what is inside its folder.`;
    if (segment.startsWith('.'))
      return `“${path}” is a hidden file. Remove it from the folder, or copy the page files to a new folder.`;
    if (/[\u0000-\u001f\u007f]/.test(segment))
      return `“${path.slice(0, 80)}” has a control character in its name.`;
  }
  return null;
}
