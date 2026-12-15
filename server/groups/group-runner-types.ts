import type { FailureDescription } from '../models/index.ts';
import type { Store } from '../store/index.ts';
import type { Groups, GroupQuote } from './groups.ts';
import type { GroupPending, GroupPublish } from './group-closing.ts';
import type { GroupPerson } from './group-note.ts';

export type ThreadMessage = {
  role?: string;
  content?: unknown;
  errorMessage?: string;
  timestamp?: number;
};
export type ThreadEntry = {
  id: string | number;
  kind?: string;
  model?: ThreadMessage[] | null;
  data?: { runId?: string | null } | null;
  journalEntryId?: string | null;
};
export type ThreadView = { entries?: ThreadEntry[] | null } | null | undefined;
export type GroupReply = {
  id: string;
  botId: string;
  chatId: string;
  runId: string | null;
  at: number;
  text: string;
  failed: string | null;
  failure: FailureDescription | null;
};
export type GroupMember = { key: string; name: unknown };
export type SystemItem = { kind: 'system'; id: string; at: number; body: string };
export type PersonItem = {
  kind: 'person';
  id: string;
  at: number;
  body: string;
  author: string;
  authorName: string;
  you: boolean;
  addressed: string[];
  replyTo?: GroupQuote | null;
};
export type BotItem = {
  kind: 'bot';
  id: string;
  at: number;
  botId: string;
  chatId: string;
  runId: string | null;
  body: string;
  failed: string | null;
  failure: FailureDescription | null;
  waitingOn?: string[];
  windowed?: true;
};
export type GroupItem = SystemItem | PersonItem | BotItem;
export type GroupBotStatus = {
  botId: string;
  chatId: string;
  state: 'waiting' | 'working' | 'thinking';
  target?: unknown;
  stopRunId?: string;
  askerName: string;
  forYou: boolean;
};
export type GroupPost = {
  groupId: string;
  account: string;
  content: unknown;
  addressed?: string[];
  requestId: string;
  replyTo?: unknown;
  assertCurrent?: () => Promise<void>;
};
export type GroupDeliveryInput = { queueId: number; ownerText: string; quote: GroupQuote | null };
export type GroupSubmitOptions = {
  source: 'owner';
  words: 'person';
  account: string;
  reply?: GroupQuote;
};
export type GroupRunnerOptions = {
  store: Store;
  groups: Groups;
  privacy: {
    canSeeBot(account: string, botId: string): boolean;
    ownsBot(account: string, botId: string): boolean;
  };
  requesters: { root(rootRunId: string): string | null | undefined };
  submit: (
    chatId: string,
    input: string,
    requestId: string,
    model: null,
    options: GroupSubmitOptions,
  ) => Promise<unknown>;
  createChat: (botId: string, title: string, model: null, owner: string) => Promise<{ id: string }>;
  stopTree: (chatId: string) => Promise<unknown>;
  monitor: (chatId: string) => Promise<ThreadView>;
  publish: GroupPublish;
  pending?: () => GroupPending[];
  activeTools?: { has(chatId: string): boolean };
  names?: () => GroupPerson[];
  pauseSchedules?: (account: string, chatIds: string[]) => void;
  retryView?: (chatId: string, account: string) => object | null | undefined;
  leaksSecret?: (account: string, content: string) => boolean;
  secretRefusal?: string;
};
export type Thrown = { message?: unknown } | null | undefined;
