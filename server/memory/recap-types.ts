import type { EntryPage } from './pi-entry.ts';

import type { RecapRequest } from './recap-generation.ts';

export type RecapRow = {
  chatId: string;
  account: string;
  botId: string;
  upToEntryId: string;
  recap: string;
  model: string;
  created: number;
};

export type BriefConversation = {
  chatId: string;
  scope: unknown;
  title: string;
  date: number;
  recap: string;
};

export type BriefMemory = { id: string; revision: number; title: string; text: string };

export type RecentNote = { id: string; revision: number; title?: string; text?: string };

export type StoredBrief = {
  scope: unknown;
  pending?: boolean;
  conversations?: BriefConversation[];
  memories?: BriefMemory[];
};

export type Brief = {
  runId: string;
  account: string;
  scope: unknown;
  pending: boolean;
  conversations: BriefConversation[];
  memories: BriefMemory[];
};

export type RecapsOptions = {
  entries: (
    chatId: string,
    query: { order: 'ascending' | 'descending' },
    limit: number,
  ) => Promise<EntryPage>;
  ownerOf: (chatId: string) => string | null | undefined;
  scopeOf?: (chatId: string) => unknown;
  runCurrent?: (chatId: string, runId: string, account: string) => boolean;
  model: (chatId: string) => { provider?: string | null; model?: string } | null | undefined;
  generate: (request: RecapRequest) => Promise<unknown>;
  memories?: (botId: string, chatId: string) => RecentNote[] | null | undefined;
  now?: () => number;
  timeoutMs?: number;
};
