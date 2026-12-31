import { lookup as lookupMime } from 'mime-types';
import { formatWhatsAppMessage } from './phone.ts';
import { WhatsAppError } from './types.ts';
import type {
  WhatsAppOutboundMediaKind,
  WhatsAppOutboundMediaPayload,
  WhatsAppSendMediaInput,
} from './types.ts';

export const WHATSAPP_MAX_MEDIA_BYTES = 25 * 1024 * 1024;
export const WHATSAPP_MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const WHATSAPP_MAX_CAPTION_CHARS = 1_024;

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const OPUS_HEAD = Buffer.from('OpusHead', 'ascii');
const AUDIO_MIMES = new Set([
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
]);

export function isOggOpus(bytes: Buffer): boolean {
  if (bytes.length < 36 || bytes.subarray(0, 4).toString('ascii') !== 'OggS') return false;
  return bytes.subarray(0, Math.min(bytes.length, 64)).includes(OPUS_HEAD);
}

function sniffMagicMime(bytes: Buffer): string | null {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 6 &&
    bytes.subarray(0, 4).toString('ascii') === 'GIF8' &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'OggS') {
    return 'audio/ogg';
  }
  return null;
}

export function detectWhatsAppMediaMime(
  fileName: string,
  bytes: Buffer,
  hintMime?: string | null,
): string {
  const cleanHint = hintMime?.split(';')[0]?.trim().toLowerCase() || '';
  if (cleanHint && cleanHint !== 'application/octet-stream') return cleanHint;
  const fromName = lookupMime(fileName);
  if (typeof fromName === 'string' && fromName) return fromName.toLowerCase();
  const sniffed = sniffMagicMime(bytes);
  if (sniffed) return sniffed;
  return cleanHint || 'application/octet-stream';
}

export function classifyWhatsAppMediaKind(
  mime: string,
  byteLength: number,
): WhatsAppOutboundMediaKind {
  const base = mime.split(';')[0]!.trim().toLowerCase();
  if (IMAGE_MIMES.has(base) && byteLength <= WHATSAPP_MAX_IMAGE_BYTES) return 'image';
  if (AUDIO_MIMES.has(base)) return 'audio';
  if (base === 'video/mp4' && byteLength <= WHATSAPP_MAX_IMAGE_BYTES) return 'video';
  return 'document';
}

export function isInspectableTextMime(mime: string, fileName: string): boolean {
  const base = mime.split(';')[0]!.trim().toLowerCase();
  if (base.startsWith('text/')) return true;
  if (
    base === 'application/json' ||
    base === 'application/xml' ||
    base === 'application/javascript' ||
    base === 'application/x-yaml'
  ) {
    return true;
  }
  return /\.(?:txt|md|markdown|json|csv|tsv|yaml|yml|xml|html|htm|log|env|ini|toml|sh|js|ts|py)$/i.test(
    fileName,
  );
}

export function buildOutboundMediaPlan(input: WhatsAppSendMediaInput): {
  payload: WhatsAppOutboundMediaPayload;
  followUpText: string | null;
} {
  if (!Buffer.isBuffer(input.bytes) || !input.bytes.length) {
    throw new WhatsAppError('File data is required.', { status: 400, code: 'invalid_input' });
  }
  if (input.bytes.length > WHATSAPP_MAX_MEDIA_BYTES) {
    throw new WhatsAppError('WhatsApp attachments cannot exceed 25 MB.', {
      status: 400,
      code: 'file_too_large',
    });
  }
  const fileName = input.fileName.trim() || 'file';
  const mime = detectWhatsAppMediaMime(fileName, input.bytes, input.mime);
  const kind = classifyWhatsAppMediaKind(mime, input.bytes.length);
  const rawCaption = typeof input.caption === 'string' ? input.caption.trim() : '';
  const formatted = rawCaption
    ? formatWhatsAppMessage(rawCaption, {
        botName: input.botName,
        chatUrl: input.chatUrl,
        includeLink: input.includeLink,
      })
    : input.botName?.trim()
      ? `[${input.botName.trim()}]`
      : '';

  if (kind === 'audio') {
    return {
      payload: { kind, bytes: input.bytes, mime, fileName },
      followUpText: rawCaption ? formatted : null,
    };
  }
  if (formatted.length > WHATSAPP_MAX_CAPTION_CHARS) {
    return {
      payload: {
        kind,
        bytes: input.bytes,
        mime,
        fileName,
        ...(input.botName?.trim() ? { caption: `[${input.botName.trim()}]` } : {}),
      },
      followUpText: formatted,
    };
  }
  return {
    payload: {
      kind,
      bytes: input.bytes,
      mime,
      fileName,
      ...(formatted ? { caption: formatted } : {}),
    },
    followUpText: null,
  };
}
