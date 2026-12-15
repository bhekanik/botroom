export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_TEXT_BYTES = 256 * 1024;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export function resolveMime(file: Blob & { name?: string; type: string }): string {
  const base = (file.type || '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'image/jpg') return 'image/jpeg';
  if (base) return base;
  const name = file.name || '';
  if (/\.png$/i.test(name)) return 'image/png';
  if (/\.jpe?g$/i.test(name)) return 'image/jpeg';
  if (/\.txt$/i.test(name)) return 'text/plain';
  return 'application/octet-stream';
}

export function defaultFileName(mime: string): string {
  if (mime === 'image/jpeg') return 'pasted-photo.jpg';
  if (mime === 'image/png') return 'pasted-photo.png';
  if (mime === 'text/plain') return 'pasted-note.txt';
  return 'pasted-file';
}

export function assertFileLimits(file: Blob, mime: string) {
  if (file.size === 0) throw new Error('The file is empty.');
  if ((mime === 'image/png' || mime === 'image/jpeg') && file.size > MAX_IMAGE_BYTES)
    throw new Error('Photo exceeds 4 MiB.');
  if (mime === 'text/plain' && file.size > MAX_TEXT_BYTES)
    throw new Error('Plain text exceeds 256 KiB.');
  if (file.size > MAX_FILE_BYTES) throw new Error('File exceeds 25 MiB.');
}
