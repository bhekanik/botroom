import { crc32 } from 'node:zlib';

export type AttachmentDetails = {
  characters?: number;
  truncated: boolean;
  inference?: 'metadata';
  width?: number;
  height?: number;
};

export const FILE_LIMITS = Object.freeze({
  count: 4,
  fileBytes: 25 * 1024 * 1024,
  imageBytes: 4 * 1024 * 1024,
  textBytes: 256 * 1024,
  pixels: 16_000_000,
  textCharacters: 16000,
  orphanMs: 24 * 3600_000,
  linkedMs: 30 * 24 * 3600_000,
  storedBytes: 64 * 1024 * 1024,
  retainedRecords: 4096,
});

export function inspectFile(bytes: unknown, mime: unknown): AttachmentDetails {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new Error('Empty attachment.');
  if (mime === 'text/plain') {
    if (bytes.length > FILE_LIMITS.textBytes) throw new Error('Plain text exceeds 256 KiB.');
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('Use a UTF-8 plain text document.');
    }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
      throw new Error('Binary documents are unsupported. Use UTF-8 plain text.');
    return { characters: text.length, truncated: text.length > FILE_LIMITS.textCharacters };
  }
  if (!['image/png', 'image/jpeg'].includes(mime as string)) {
    if (
      typeof mime !== 'string' ||
      !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime)
    )
      throw new Error('Use a valid file content type.');
    if (bytes.length > FILE_LIMITS.fileBytes) throw new Error('File exceeds 25 MiB.');
    return { truncated: false, inference: 'metadata' };
  }
  if (bytes.length > FILE_LIMITS.imageBytes) throw new Error('Photo exceeds 4 MiB.');
  let width: number | undefined, height: number | undefined;
  if (mime === 'image/png') {
    if (bytes.length < 45 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
      throw new Error('PNG signature does not match.');
    let offset = 8,
      seenData = false,
      ended = false;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset),
        type = bytes.toString('ascii', offset + 4, offset + 8);
      if (length > bytes.length - offset - 12) throw new Error('Invalid PNG chunk length.');
      if (offset === 8) {
        if (type !== 'IHDR' || length !== 13) throw new Error('Invalid PNG header.');
        width = bytes.readUInt32BE(offset + 8);
        height = bytes.readUInt32BE(offset + 12);
      }
      if (
        crc32(bytes.subarray(offset + 4, offset + 8 + length)) !==
        bytes.readUInt32BE(offset + 8 + length)
      )
        throw new Error('PNG checksum mismatch.');
      if (type === 'acTL') throw new Error('Animated PNG is unsupported.');
      if (type === 'IDAT') seenData = true;
      offset += length + 12;
      if (type === 'IEND') {
        ended = length === 0 && offset === bytes.length;
        break;
      }
    }
    if (!ended || !seenData) throw new Error('Incomplete PNG.');
  } else {
    if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
      throw new Error('JPEG signature does not match.');
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) throw new Error('Invalid JPEG header.');
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 218 || marker === 217) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) throw new Error('Invalid JPEG segment.');
      if ([192, 193, 194].includes(marker!)) {
        if (length < 8) throw new Error('Invalid JPEG dimensions.');
        height = bytes.readUInt16BE(offset + 3);
        width = bytes.readUInt16BE(offset + 5);
      }
      offset += length;
    }
  }
  if (!width || !height || width * height > FILE_LIMITS.pixels || width > 16000 || height > 16000)
    throw new Error('Photo must have valid dimensions and at most 16 million pixels.');
  return { width, height, truncated: false };
}
