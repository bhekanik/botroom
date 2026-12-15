import type { RunStatus } from './run-slices.ts';
import type { LabelSource } from '../trust/index.ts';

export type BotRow = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  created: string;
};
export type StoredChatRow = {
  id: string;
  botId: string;
  title: string;
  parentId: string | null;
  rootId: string;
  lineage: string;
  created: string;
};
export type ChatRow = Omit<StoredChatRow, 'lineage'> & { lineage: string[] };
export type RunRow = {
  id: string;
  chatId: string;
  requestId: string;
  rootRunId: string;
  deadline: number;
  status: RunStatus;
  created: number;
};
export type RunUsageRow = {
  modelCalls: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  firstPromptTokens: number;
};
export type RunLabels = { integrity: string; confidentiality: string; sources: LabelSource[] };
export type ActivityRow = {
  id: number;
  chatId: string | null;
  kind: string;
  text: string;
  created: string;
};
export type PreferenceAuditRow = {
  id: number;
  setting: string;
  beforeValue: string;
  afterValue: string;
  actor: string;
  created: number;
  batch: number | null;
};
export type ThreadRow = {
  chatId: string;
  botId: string;
  kind: string;
  audience: string | null;
  createdAt: number;
};
export type StoredJournalEntryRow = {
  id: string;
  chatId: string;
  episodeId: string | null;
  seq: number;
  kind: string;
  authorKind: string;
  authorId: string | null;
  audience: string | null;
  runId: string | null;
  helperRunId: string | null;
  workItemId: string | null;
  artifactId: string | null;
  piEntryId: string | null;
  payloadJson: string;
  hash: string;
  createdAt: number;
};
export type JournalPayload = Record<string, unknown>;
export type JournalEntryRow = StoredJournalEntryRow & { payload: JournalPayload };
export type JournalAnchorRow = Pick<
  StoredJournalEntryRow,
  'id' | 'runId' | 'piEntryId' | 'authorKind'
>;
export type JournalMeta = Partial<
  Pick<
    StoredJournalEntryRow,
    | 'id'
    | 'episodeId'
    | 'authorKind'
    | 'authorId'
    | 'audience'
    | 'runId'
    | 'helperRunId'
    | 'workItemId'
    | 'artifactId'
    | 'piEntryId'
  >
>;
export type EpisodeRow = {
  id: string;
  chatId: string;
  seq: number;
  title: string;
  status: string;
  pinned: number;
  startEntryId: string;
  endEntryId: string | null;
  recap: string | null;
  openedAt: number;
  closedAt: number | null;
  revision: number;
};
export type BotInput = {
  name?: unknown;
  instructions?: unknown;
  provider?: unknown;
  model?: unknown;
};
export type PreferenceChangeOptions = { expectedRevision?: number; actor?: string };
export type PreferenceChange<State> = {
  setting: string;
  before: State;
  after: State;
  revision: number;
  auditId: number;
};
