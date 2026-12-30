import type { Confidentiality } from '../trust/index.ts';
import type { ModelRef } from '../models/index.ts';
import type { Constraints } from './constraints.ts';
import type { AboutYou } from './about-you.ts';
import type { MemoryProposals } from './memory-proposals.ts';
import type { DreamJobStatus } from './dream-jobs.ts';
import type { NoteSource } from './knowledge.ts';
import type { EntryPage, PiEntry } from './pi-entry.ts';

export type DreamPhase =
  | 'boundary'
  | 'source'
  | 'inference'
  | 'validation'
  | 'plan'
  | 'staging'
  | 'verification'
  | 'publication'
  | 'coverage'
  | 'metadata';
export type DreamAuthority = { kind: string; only?: boolean; deadline?: number };
export type DreamCursor = { _dreamLast?: PiEntry['id']; _recordSeq?: number; _callAt?: number };
export type DreamChatMetadata = {
  lifecycle: { revision: number };
  runId?: string | null;
};
export type DreamWindowChat = {
  chatId: string;
  upper: PiEntry['id'];
  metadata: DreamChatMetadata | null;
  previousCursor: DreamCursor | null;
  complete: boolean;
  entries: { id: PiEntry['id']; hash: string }[];
  next: unknown;
};
export type DreamRecordKind = 'outcome' | 'helper' | 'file' | 'recap' | 'call';
export type DreamSourceText = NoteSource & {
  body: string;
  said?: string;
  record?: DreamRecordKind;
};
export type DreamNoteEffect = {
  kind?: 'note';
  id: string;
  input: {
    id?: string;
    expectedRevision?: number;
    note: Record<string, unknown> & { title: string; body: string };
  };
  derived?: { id: string; revision: number }[];
  sources: NoteSource[];
  retire?: { replacement: string | null };
};
export type DreamConstraintEffect = {
  kind: 'constraint';
  id: string;
  input: { text: string; kind: string; quote?: string };
  sources: NoteSource[];
};
export type DreamProfileEffect = {
  kind: 'profile';
  id: string;
  input: { text: string; category: string; quote: string; said?: boolean };
  sources: NoteSource[];
};
export type DreamPromotionEffect = {
  kind: 'promotion';
  id: string;
  input: {
    text: string;
    category: string;
    excerpt: string;
    against?: { id: string; text: string };
  };
  note: { id: string; revision: number };
  sources: NoteSource[];
};
export type DreamEffect =
  | DreamNoteEffect
  | DreamConstraintEffect
  | DreamProfileEffect
  | DreamPromotionEffect;
export type DreamPromotable = { id: string; revision: number; title: string; body: string };
export type DreamProposal = {
  notes: {
    id?: string;
    expectedRevision?: number;
    title: string;
    body: string;
    sources: number[];
  }[];
  reason: string;
  retire?: { id: string; expectedRevision: number; replacedBy?: number; sources: number[] }[];
  constraints?: { text: string; kind?: string; quote?: string; sources: number[] }[];
  facts?: { text: string; category: string; quote: string; said?: boolean; sources: number[] }[];
  promote?: {
    note: number;
    text: string;
    category: string;
    excerpt: string;
    conflicts?: number;
  }[];
};
export type DreamIntent = {
  acknowledgements: { chatId: string; entryId: NoteSource['entryId']; inputHash: string }[];
  questions: string[];
};
export type DreamFailureReport = {
  phase: string;
  category: string;
  checks?: string[];
  message?: string;
};
export type DreamReport = {
  covered: (NoteSource & { hash: string })[];
  skipped: {
    chatId: string;
    entryId?: NoteSource['entryId'];
    timestamp?: number | null;
    hash?: string;
    reason: string;
  }[];
  notes: {
    effectId: string;
    id: string;
    title: string;
    status: string;
    revision?: number;
    action?: ManifestRow['action'];
    sources?: NoteSource[];
  }[];
  resolved: { chatId: string; reason: string }[];
  inputTainted?: boolean;
  inputTaintConfidentiality?: Confidentiality | null;
  limits: Record<string, number>;
  shared: string;
  scope?: { botId: string; totalChats: number; visitedChats: string[]; notVisited: number };
  constraints?: { id: string; text: string; kind: string; effectId: string; status: string }[];
  facts?: { effectId: string; status: string; id?: string }[];
  promotions?: { effectId?: string; noteId: string; status: string; id?: string }[];
  noteReads?: { id: string; revision: number }[];
  metadataSkips?: { chatId: string; reason: string }[];
  skillGuidance?: unknown;
  selectedModel?: ModelRef | null;
  reason?: string;
  failure?: DreamFailureReport;
  previousFailure?: DreamFailureReport;
  notice?: string;
  captureCommitted?: boolean;
};
export type StoredDreamJob = {
  id: string;
  botId: string;
  chatId: string;
  requestId: string;
  status: DreamJobStatus;
  created: number;
  deadline: number;
  authority: string;
  window: string | null;
  proposal: string | null;
  report: string;
  generation: number | null;
  verifier: string | null;
};
export type DreamJob = Omit<
  StoredDreamJob,
  'authority' | 'window' | 'proposal' | 'report' | 'verifier'
> & {
  authority: DreamAuthority;
  window: DreamWindowChat[] | null;
  proposal: DreamEffect[] | null;
  report: DreamReport;
  verifier: string[] | null;
};
export type DreamSchedule = { type: 'daily'; time: string; timezone: string | null };
export type StoredDreamSettings = {
  botId: string;
  enabled: number;
  spec: string | null;
  nextDue: number | null;
  lastDay: string;
};
export type DreamSettings = {
  botId: string;
  enabled: boolean;
  spec: DreamSchedule | null;
  nextDue: number | null;
  lastDay?: string;
};
export type RollbackRow = {
  jobId: string;
  botId: string;
  path: string;
  noteCount: number;
  createdAt: number;
  undoneAt: number | null;
  auditId: number | null;
  expiresAt: number;
};
export type ManifestRow = {
  effectId: string;
  id: string;
  action: 'create' | 'update' | 'supersede' | 'forget';
  revision: number;
  sha256: string;
  sources: NoteSource[];
};
export type BeforeRow = ManifestRow & { before: string | null };
export type StagedRow = BeforeRow & {
  effect: DreamNoteEffect;
  text: string;
  preimage: string | null;
};
export type EntryQuery = {
  order: 'ascending' | 'descending';
  maxEntryId?: PiEntry['id'];
  minEntryId?: PiEntry['id'];
};
export type DreamRequest<Cost> = {
  input: unknown;
  signal?: AbortSignal;
  onSelect?: (model: ModelRef | null) => void;
  cost: Cost;
};
export type DreamFinish = {
  job: DreamJob;
  window: DreamWindowChat[];
  intent: DreamIntent;
  report: DreamReport;
  check: () => DreamJob;
  bounded: <Result>(operation: () => Result | Promise<Result>) => Promise<Result>;
};
export type DreamOptions = {
  entries: (
    chatId: string,
    query: EntryQuery,
    limit: number,
    cursor?: DreamCursor,
  ) => Promise<EntryPage>;
  boundaries?:
    | ((chatIds: string[]) => Promise<{ chatId: string; upper: PiEntry['id'] | undefined }[]>)
    | null;
  generate: (request: DreamRequest<{ botId: string; chatId: string }>) => Promise<unknown>;
  guidance?: (job: DreamJob) => unknown;
  authorize?: (subject: { botId: string; chatId: string; authority: DreamAuthority }) => void;
  metadata?: (chatId: string) => DreamChatMetadata | null;
  eligible?: (chatId: string) => boolean;
  personWords?: (entry: PiEntry) => boolean;
  sameAudience?: (chatId: string, otherChatId: string) => boolean;
  homeChat?:
    | ((botId: string, options?: { eligible?: boolean }) => { id: string } | null | undefined)
    | null;
  constraints?: Pick<Constraints, 'addFromDream'> | null;
  profile?: {
    proposals: Pick<MemoryProposals, 'addFromDream'>;
    aboutYou: Pick<AboutYou, 'applies' | 'active' | 'remember'>;
  } | null;
  accountOf?: (botId: string) => string;
  finish?: (work: DreamFinish) => Promise<void> | void;
  now?: () => number;
  timeoutMs?: number;
  fault?: (point: string) => void;
  directory?: string;
  rehearsal?: boolean;
};
