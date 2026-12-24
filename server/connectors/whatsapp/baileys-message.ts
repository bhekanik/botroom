import { downloadMediaMessage, normalizeMessageContent } from 'baileys';
import type { proto, WAMessage } from 'baileys';
import type { WhatsAppInboundMedia } from './types.ts';

export type MinimalLogger = {
  level: string;
  child: () => MinimalLogger;
  trace: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  fatal: (...args: unknown[]) => void;
};

export function extractTextFromContent(content: proto.IMessage | null | undefined): string {
  if (!content) return '';
  const normalized = normalizeMessageContent(content);
  if (!normalized) return '';
  return (
    normalized.conversation ||
    normalized.extendedTextMessage?.text ||
    normalized.imageMessage?.caption ||
    normalized.videoMessage?.caption ||
    normalized.documentMessage?.caption ||
    ''
  ).trim();
}

export function extractContextInfo(
  content: proto.IMessage | null | undefined,
): proto.IContextInfo | null | undefined {
  if (!content) return null;
  return (
    content.extendedTextMessage?.contextInfo ??
    content.imageMessage?.contextInfo ??
    content.videoMessage?.contextInfo ??
    content.documentMessage?.contextInfo ??
    content.audioMessage?.contextInfo ??
    content.stickerMessage?.contextInfo ??
    null
  );
}

export function extractMedia(
  msg: WAMessage,
  content: proto.IMessage,
  reuploadRequest: (msg: WAMessage) => Promise<WAMessage>,
  logger: MinimalLogger,
): WhatsAppInboundMedia | null {
  const download = async (): Promise<Buffer> => {
    const out = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { reuploadRequest, logger: logger as never },
    );
    return Buffer.isBuffer(out) ? out : Buffer.from(out as Uint8Array);
  };
  if (content.audioMessage) {
    return {
      kind: 'audio',
      mime: content.audioMessage.mimetype ?? 'audio/ogg',
      fileName: 'voice-note.ogg',
      caption: '',
      download,
    };
  }
  if (content.imageMessage) {
    const mime = content.imageMessage.mimetype ?? 'image/jpeg';
    const ext = mime.includes('png') ? 'png' : 'jpg';
    return {
      kind: 'image',
      mime,
      fileName: `whatsapp-photo.${ext}`,
      caption: (content.imageMessage.caption ?? '').trim(),
      download,
    };
  }
  if (content.documentMessage) {
    return {
      kind: 'document',
      mime: content.documentMessage.mimetype ?? 'application/octet-stream',
      fileName: content.documentMessage.fileName?.trim() || 'whatsapp-document',
      caption: (content.documentMessage.caption ?? '').trim(),
      download,
    };
  }
  if (
    content.videoMessage ||
    content.locationMessage ||
    content.liveLocationMessage ||
    content.contactMessage ||
    content.contactsArrayMessage ||
    content.stickerMessage
  ) {
    return {
      kind: 'unsupported',
      mime: content.videoMessage?.mimetype ?? null,
      fileName: null,
      caption: (content.videoMessage?.caption ?? '').trim(),
    };
  }
  return null;
}

export function messageTimestampMs(raw: WAMessage['messageTimestamp']): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw * 1000;
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return Number(raw) * 1000;
  if (raw && typeof raw === 'object' && 'toNumber' in raw && typeof raw.toNumber === 'function') {
    const num = raw.toNumber();
    return Number.isFinite(num) ? num * 1000 : null;
  }
  return null;
}
