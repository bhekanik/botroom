import type { WhatsAppOwnerInboundEvent } from '../../connectors/index.ts';

export type StoredMessage = {
  text: string;
  quoted: string | null;
  quotedId?: string | null;
  forwarded?: boolean;
  media: string | null;
  quotedFile?: boolean;
  deleted?: boolean;
  forBot?: string;
  jid: string;
};

export const EDIT_ID = /^(?:edit|deleted)-(.+)-\d+$/;
export const originalId = (waMessageId: string): string =>
  EDIT_ID.exec(waMessageId)?.[1] ?? waMessageId;
export const NOTE_ID = /^deleted-/;
export const VOTE_ID = /^vote-/;

const MEDIA_LABELS: Readonly<Record<string, string>> = {
  audio: 'Voice note',
  image: 'Photo',
  video: 'Video',
  sticker: 'Sticker',
};

export const storedMessage = (event: WhatsAppOwnerInboundEvent): StoredMessage => ({
  text: event.text,
  quoted: event.quotedText,
  quotedId: event.quotedMessageId,
  forwarded: event.forwarded ?? false,
  media: event.media?.kind ?? null,
  quotedFile: Boolean(event.quotedMedia),
  forBot: event.forBot,
  jid: event.senderJid,
});

export function readStored(body: string | null | undefined): StoredMessage | null {
  if (!body) return null;
  try {
    return JSON.parse(body) as StoredMessage;
  } catch {
    return null;
  }
}

export const describeStored = (message: StoredMessage): string =>
  message.text || MEDIA_LABELS[message.media ?? ''] || 'File';
