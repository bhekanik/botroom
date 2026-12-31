export type NotificationPriority = 'urgent' | 'normal' | 'passive';

type AttentionItemBase = {
  chatId: string;
  target: string;
  at?: number | null;
  proposedAt?: number | null;
  body?: string | null;
  subtitle?: string | null;
  expiresAt?: number | null;
  priority?: NotificationPriority;
  options?: string[];
  imageUrl?: string | null;
  [field: string]: unknown;
};
export type AttentionItem =
  | (AttentionItemBase & { kind: 'input' | 'failure' })
  | (AttentionItemBase & { kind: 'escalation'; groupId: string; reply: string })
  | (AttentionItemBase & { kind: 'result'; eventId: number });
export type AttentionEvent = {
  id: number;
  chatId: string;
  messageKey: string;
  kind: string;
  timestamp: number | null;
};
type MessagePart = { type?: unknown; text?: unknown };
export type TranscriptMessage = {
  role?: unknown;
  content?: string | MessagePart[] | null;
  errorMessage?: unknown;
  stopReason?: unknown;
  timestamp?: unknown;
};
export type TranscriptEntry = { id?: unknown; model?: TranscriptMessage[] | null };
export type TranscriptView = { entries?: TranscriptEntry[] } | null | undefined;
export type ChatAttention = {
  chatId: string;
  botId: string;
  unread: number;
  replies: number;
  failures: number;
  pending: number;
  actionable: number;
};
export type ReceiptInput = { chatId: string; eventIds: number[]; context?: unknown };
export type FailureSeenInput = { chatId: string; runId: string };
export type ReadThroughInput = { through: number; chatId?: string; context?: unknown };
export type AttentionOptions = {
  monitor?: (chatId: string) => TranscriptView | Promise<TranscriptView>;
  pending?: () => AttentionItem[];
  doctorSuperseded?: (chatId: string, runId: string) => boolean;
  doctorJudged?: (chatId: string, runId: string) => boolean;
  quietIn?: (chatId: string, entries: TranscriptEntry[]) => (message: TranscriptMessage) => boolean;
  skips?: (chatId: string) => boolean;
  taskChats?: () => ReadonlySet<string>;
  now?: () => number;
};
export const ATTENTION_CURSOR_EVENTS = Object.freeze({
  'index-entry': {
    method: 'index',
    table: 'attention_events',
    account: false,
    meaning:
      'A committed assistant message becomes one received event; an entry already indexed adds nothing.',
  },
  'mark-received': {
    method: 'read',
    table: 'attention_reads',
    account: true,
    meaning: 'The reader saw these received events of one chat; a retry changes nothing.',
  },
  'mark-read-through': {
    method: 'readThrough',
    table: 'attention_reads',
    account: true,
    meaning:
      'The reader saw every unread reply up to an event id; failures are never marked, and a retry finds nothing left.',
  },
  'see-failure': {
    method: 'seeFailure',
    table: 'failure_seen',
    account: true,
    meaning:
      'The account has this failed run in front of it, so it stops counting as "Couldn’t finish"; a newer run is unseen again.',
  },
  'expire-event': {
    method: 'expire',
    table: 'attention_events',
    account: false,
    meaning:
      'An event older than the retention window goes; the reply stays in the journal, and a reply that old is never indexed again.',
  },
  'expire-receipts': {
    method: 'expire',
    table: 'attention_reads',
    account: false,
    meaning:
      'Every account’s receipts of an expired event go with it; receipts of a kept event stay.',
  },
});
