import type { Row } from '@/transcript';
import type { Transcript, TranscriptItem } from '@/data';
import type { GroupMessageQuote } from '../../../contracts/generated/api-types.generated.ts';

export const replyTargets = (items: readonly TranscriptItem[]) =>
  items
    .filter((item) => item.kind !== 'system' && !!item.body.trim())
    .map((item) => ({ entryId: item.id, messageIndex: 0 }));

export const spokenRows = (items: readonly TranscriptItem[]): Row[] =>
  items
    .filter((item) => item.kind === 'bot' && !item.failed && item.body.trim())
    .map((item) => ({
      kind: 'bot',
      key: item.id,
      text: item.body,
      date: null,
      receivedId: null,
      runStart: true,
    }));

export const botsAreBusy = (transcript: Transcript | undefined) =>
  !!transcript && (transcript.status.length > 0 || transcript.queued.length > 0);

export const quoteOf = (item: TranscriptItem, botName: string): GroupMessageQuote => ({
  target: { entryId: item.id, messageIndex: 0 },
  role: item.kind === 'bot' ? 'assistant' : 'user',
  text: item.body.slice(0, 32_000),
  authorName: item.you ? 'You' : (item.authorName ?? botName),
});
