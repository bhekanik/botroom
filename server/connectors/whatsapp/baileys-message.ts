import { downloadMediaMessage, getContentType, normalizeMessageContent } from 'baileys';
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
    normalized.ptvMessage?.caption ||
    describeCard(normalized)
  ).trim();
}

function place(
  location: Pick<proto.Message.ILocationMessage, 'degreesLatitude' | 'degreesLongitude'>,
): string | null {
  const { degreesLatitude: latitude, degreesLongitude: longitude } = location;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  return `${latitude}, ${longitude} (https://maps.google.com/?q=${latitude},${longitude})`;
}

function vcardLine(contact: proto.Message.IContactMessage): string {
  const lines = (contact.vcard ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const values = (field: string) =>
    lines
      .filter((line) => new RegExp(`^(?:item\\d+\\.)?${field}[;:]`, 'i').test(line))
      .map((line) =>
        line
          .slice(line.indexOf(':') + 1)
          .replace(/\\([,;])/g, '$1')
          .trim(),
      )
      .filter(Boolean);
  const details = [
    ...values('TEL'),
    ...values('EMAIL'),
    ...values('ORG').map((org) => org.replace(/;+$/, '').replaceAll(';', ', ')),
  ];
  return [contact.displayName?.trim() || values('FN')[0] || 'Unnamed contact', ...details].join(
    ' · ',
  );
}

function describeCard(content: proto.IMessage): string {
  const location = content.locationMessage;
  if (location) {
    const label = [location.name, location.address, location.comment].filter(Boolean).join(', ');
    return `[Location] ${[label, place(location)].filter(Boolean).join(' · ')}`;
  }
  const live = content.liveLocationMessage;
  if (live)
    return `[Live location, where they were when they shared it] ${[live.caption, place(live)].filter(Boolean).join(' · ')}`;
  if (content.contactMessage) return `[Contact] ${vcardLine(content.contactMessage)}`;
  if (content.contactsArrayMessage)
    return `[Contacts]\n${(content.contactsArrayMessage.contacts ?? []).map((contact) => `- ${vcardLine(contact)}`).join('\n')}`;
  const poll =
    content.pollCreationMessage ??
    content.pollCreationMessageV2 ??
    content.pollCreationMessageV3 ??
    content.pollCreationMessageV5 ??
    content.pollCreationMessageV6;
  if (poll)
    return `[Poll] ${poll.name ?? ''}\n${(poll.options ?? []).map((option) => `- ${option.optionName ?? ''}`).join('\n')}`;
  const event = content.eventMessage;
  if (event) {
    const start = Number(event.startTime ?? 0);
    return `[Event] ${[
      event.name,
      start ? new Date(start * 1000).toISOString() : null,
      event.location?.name,
      event.description,
      event.joinLink,
    ]
      .filter(Boolean)
      .join(' · ')}`;
  }
  const invite = content.groupInviteMessage;
  if (invite) return `[WhatsApp group invite] ${invite.groupName ?? ''}`;
  return '';
}

const QUIET_CONTENT = new Set([
  'protocolMessage',
  'reactionMessage',
  'encReactionMessage',
  'pollUpdateMessage',
  'secretEncryptedMessage',
  'senderKeyDistributionMessage',
  'albumMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'encEventResponseMessage',
  'encCommentMessage',
  'messageHistoryBundle',
  'messageHistoryNotice',
  'placeholderMessage',
]);

export function extractContextInfo(
  content: proto.IMessage | null | undefined,
): proto.IContextInfo | null | undefined {
  if (!content) return null;
  const type = getContentType(content);
  const body = type ? content[type] : null;
  if (body && typeof body === 'object' && 'contextInfo' in body && body.contextInfo)
    return body.contextInfo as proto.IContextInfo;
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
      seconds: content.audioMessage.seconds ?? null,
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
  const video = content.videoMessage ?? content.ptvMessage;
  if (video) {
    return {
      kind: 'video',
      mime: video.mimetype ?? 'video/mp4',
      fileName: content.ptvMessage ? 'whatsapp-video-note.mp4' : 'whatsapp-video.mp4',
      caption: (video.caption ?? '').trim(),
      seconds: video.seconds ?? null,
      preview: video.jpegThumbnail?.length ? Buffer.from(video.jpegThumbnail) : null,
      download,
    };
  }
  if (content.stickerMessage) {
    return {
      kind: 'sticker',
      mime: content.stickerMessage.mimetype ?? 'image/webp',
      fileName: 'whatsapp-sticker.webp',
      caption: '',
      preview: content.stickerMessage.pngThumbnail?.length
        ? Buffer.from(content.stickerMessage.pngThumbnail)
        : null,
      download,
    };
  }
  const type = getContentType(content);
  if (type && !QUIET_CONTENT.has(type) && !extractTextFromContent(content)) {
    return { kind: 'unsupported', mime: null, fileName: null, caption: '' };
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
