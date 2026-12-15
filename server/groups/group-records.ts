import type { GroupMessageQuote } from '../../contracts/index.ts';

export const GROUP_LIMITS = Object.freeze({
  people: 8,
  bots: 6,
  message: 4000,
  name: 80,
  queue: 5,
  open: 64,
  digestMessages: 40,
  digestCharacters: 12000,
});

export const GROUP_QUEUE_TRANSITIONS = Object.freeze({
  start: Object.freeze({ from: Object.freeze(['queued']), to: 'delivering' }),
  deliver: Object.freeze({ from: Object.freeze(['delivering']), to: 'delivered' }),
  fail: Object.freeze({ from: Object.freeze(['delivering']), to: 'failed' }),
  cancel: Object.freeze({ from: Object.freeze(['queued']), to: 'cancelled' }),
  restart: Object.freeze({ from: Object.freeze(['delivering']), to: 'queued' }),
});
export const GROUP_ESCALATION_EVENTS = Object.freeze({
  raise: Object.freeze({ from: Object.freeze([]), to: 'open' }),
  replied: Object.freeze({ from: Object.freeze(['open']), to: 'cleared' }),
  closed: Object.freeze({ from: Object.freeze(['open']), to: 'cleared' }),
});

export type GroupQueueStatus =
  (typeof GROUP_QUEUE_TRANSITIONS)[keyof typeof GROUP_QUEUE_TRANSITIONS]['to'];
export type GroupEscalationStatus =
  (typeof GROUP_ESCALATION_EVENTS)[keyof typeof GROUP_ESCALATION_EVENTS]['to'];
export type GroupEscalationClear = Exclude<keyof typeof GROUP_ESCALATION_EVENTS, 'raise'>;
export type GroupMemberKind = 'person' | 'bot';

export type GroupRow = {
  id: string;
  name: string;
  owner: string;
  persistent: number;
  created: number;
  lastActivity: number;
  botReplyAt: number | null;
  resolvedAt: number | null;
  closeAttempts: number;
  closeError: string | null;
  closingSince: number | null;
  archivedAt: number | null;
  revision: number;
};
export type GroupBotChat = { botId: string; chatId: string };
export type GroupMessageRow = {
  id: number;
  groupId: string;
  author: string;
  kind: 'person' | 'system';
  body: string;
  addressed: string;
  requestId: string | null;
  created: number;
};
export type GroupQueueRow = {
  id: number;
  groupId: string;
  botId: string;
  messageId: number;
  account: string;
  status: GroupQueueStatus;
  created: number;
  error: string | null;
};
export type GroupEscalationRow = {
  id: number;
  groupId: string;
  chatId: string;
  botId: string;
  replyId: string;
  account: string;
  created: number;
  status: GroupEscalationStatus;
  clearedAt: number | null;
  clearedBy: GroupEscalationClear | null;
};
export type GroupRunInputRow = { runId: string; queueId: number; ownerText: string };
export type GroupQuote = ReturnType<typeof GroupMessageQuote.parse>;
export type GroupMessageInput = {
  groupId: string;
  author: string;
  body: string;
  addressed: string[];
  requestId: string;
  requestedAddressed?: string[];
  replyTo?: unknown;
  quote?: GroupQuote | null;
};
export type StoredGroupMessage = { message: GroupMessageRow; created: boolean };
export type GroupCreateInput = {
  id: string;
  name: unknown;
  people: Iterable<string>;
  bots: Iterable<string>;
  persistent: unknown;
  actor: string;
  actionId: unknown;
};
