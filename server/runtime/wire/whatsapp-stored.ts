import type { WhatsAppOwnerInboundEvent, WhatsAppService } from '../../connectors/index.ts';
import type { WhatsAppItem } from './whatsapp-media.ts';

export type StoredMessage = {
  text: string;
  quoted: string | null;
  quotedId?: string | null;
  forwarded?: boolean;
  media: string | null;
  heard?: string;
  quotedFile?: boolean;
  deleted?: boolean;
  withdrawn?: boolean;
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

export const wordsOf = (message: StoredMessage): string => message.heard ?? describeStored(message);

export const describeStored = (message: StoredMessage): string =>
  message.text || MEDIA_LABELS[message.media ?? ''] || 'File';

export function keepWords(
  turns: WhatsAppService['store'],
  account: string,
  { event, spoken, words }: WhatsAppItem,
): void {
  const stored = spoken && words ? readStored(turns.turn(account, event.waMessageId)?.body) : null;
  if (stored)
    turns.rewriteTurn(account, event.waMessageId, JSON.stringify({ ...stored, heard: words }));
}
