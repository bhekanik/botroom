const MAX_NAME_LENGTH = 160;
const CONTROL_CHARS = /[\x00-\x1f]/g;
const PATH_SEPARATORS = /[/\\]+/g;
const MISMATCHED_IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|avif|bmp|heic|heif|tiff?|svg)$/i;

const EXTENSION_MIMES: readonly (readonly [RegExp, string])[] = [
  [/\.png$/i, 'image/png'],
  [/\.jpe?g$/i, 'image/jpeg'],
  [/\.webp$/i, 'image/webp'],
  [/\.gif$/i, 'image/gif'],
  [/\.avif$/i, 'image/avif'],
  [/\.bmp$/i, 'image/bmp'],
  [/\.heic$/i, 'image/heic'],
  [/\.heif$/i, 'image/heif'],
  [/\.tiff?$/i, 'image/tiff'],
  [/\.svg$/i, 'image/svg+xml'],
];

export type SupportedImageMime = 'image/png' | 'image/jpeg';

export type ClipboardImageExtraction = {
  images: File[];
  unsupportedCount: number;
  sourceNames: Set<string>;
};

export function normalizeImageMime(rawType: string | undefined, fileName?: string): string {
  const base = (rawType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'image/jpg') return 'image/jpeg';
  if (base) return base;
  if (fileName) {
    for (const [pattern, mime] of EXTENSION_MIMES) {
      if (pattern.test(fileName)) return mime;
    }
  }
  return '';
}

export function isSupportedImageMime(mime: string): mime is SupportedImageMime {
  return mime === 'image/png' || mime === 'image/jpeg';
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

export function normalizeImageFileName(
  rawName: string | undefined,
  mime: SupportedImageMime,
  index: number,
): string {
  const ext = mime === 'image/png' ? '.png' : '.jpg';
  const expected = mime === 'image/png' ? /\.png$/i : /\.jpe?g$/i;
  const fallback = index === 0 ? `pasted-photo${ext}` : `pasted-photo-${index + 1}${ext}`;
  const cleaned = (rawName ?? '').replace(CONTROL_CHARS, '').replace(PATH_SEPARATORS, '-').trim();
  if (!cleaned) return fallback;
  if (expected.test(cleaned)) {
    if (cleaned.length <= MAX_NAME_LENGTH) return cleaned;
    const match = expected.exec(cleaned)!;
    const actualExt = match[0];
    const stem = cleaned.slice(0, cleaned.length - actualExt.length);
    return `${stem.slice(0, MAX_NAME_LENGTH - actualExt.length)}${actualExt}`;
  }
  const stripped = cleaned.replace(MISMATCHED_IMAGE_EXTENSION, '').trim();
  const base = stripped || (index === 0 ? 'pasted-photo' : `pasted-photo-${index + 1}`);
  return `${base.slice(0, MAX_NAME_LENGTH - ext.length)}${ext}`;
}

function fileSignature(file: File, mime: string): string {
  return `${file.name}\0${mime}\0${file.size}`;
}

function normalizeFile(file: File, mime: SupportedImageMime, index: number): File {
  const name = normalizeImageFileName(file.name, mime, index);
  if (file.name === name && file.type === mime) return file;
  return new File([file], name, { type: mime, lastModified: file.lastModified });
}

export function extractClipboardImages(
  clipboardData: Pick<DataTransfer, 'files' | 'items'> | null | undefined,
): ClipboardImageExtraction {
  const images: File[] = [];
  const sourceNames = new Set<string>();
  let unsupportedCount = 0;
  if (!clipboardData) return { images, unsupportedCount, sourceNames };

  const seenObjects = new Set<File>();
  const itemSignatureCounts = new Map<string, number>();
  const candidates: { file: File; mime: string }[] = [];

  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (!file) {
      const mime = normalizeImageMime(item.type);
      if (isImageMime(mime) && !isSupportedImageMime(mime)) unsupportedCount++;
      continue;
    }
    if (seenObjects.has(file)) continue;
    seenObjects.add(file);
    const mime = normalizeImageMime(file.type || item.type, file.name);
    const sig = fileSignature(file, mime);
    itemSignatureCounts.set(sig, (itemSignatureCounts.get(sig) ?? 0) + 1);
    candidates.push({ file, mime });
  }

  for (const file of Array.from(clipboardData.files ?? [])) {
    if (seenObjects.has(file)) continue;
    const mime = normalizeImageMime(file.type, file.name);
    const sig = fileSignature(file, mime);
    const matched = itemSignatureCounts.get(sig) ?? 0;
    if (matched > 0) {
      itemSignatureCounts.set(sig, matched - 1);
      continue;
    }
    seenObjects.add(file);
    candidates.push({ file, mime });
  }

  for (const { file, mime } of candidates) {
    const rawName = file.name.trim();
    if (isSupportedImageMime(mime)) {
      if (rawName) sourceNames.add(rawName);
      images.push(normalizeFile(file, mime, images.length));
    } else if (isImageMime(mime)) {
      if (rawName) sourceNames.add(rawName);
      unsupportedCount++;
    }
  }

  return { images, unsupportedCount, sourceNames };
}

export function shouldPreservePastedText(
  rawText: string,
  sourceNames: ReadonlySet<string>,
): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  if (!sourceNames.size) return true;
  const lines = trimmed
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return !(lines.length > 0 && lines.every((line) => sourceNames.has(line)));
}
