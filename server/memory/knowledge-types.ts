import type { KNOWLEDGE_STATUSES, KNOWLEDGE_SCOPES } from './knowledge-state.ts';

export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

export type KnowledgeScope = (typeof KNOWLEDGE_SCOPES)[number];

export type NoteSource = { chatId: string; entryId: string | number; timestamp: number | null };

export type NoteLink = { type: string; id: string };

export type NoteContent = {
  title: string;
  body: string;
  type: string;
  tags: string[];
  links: NoteLink[];
  claim: string;
  eventTime: string | null;
  validFrom: string | null;
  validUntil: string | null;
  confidence: number;
  sensitivity: string;
};

export type ReviewReceipt = {
  id: string;
  fingerprint: string;
  revision: number;
  reviewedAt: number;
};

export type DreamReceipt = { id: string; hash: string };

export type KnowledgeNote = NoteContent & {
  id: string;
  botId: string;
  revision: number;
  scope: KnowledgeScope;
  status: KnowledgeStatus;
  legacyKey?: string;
  sources: NoteSource[];
  blockedSources: NoteSource[];
  created: string;
  observed: string;
  history: string[];
  reviewReceipt?: ReviewReceipt;
  dreamReceipt?: DreamReceipt;
};

export type NoteView = NoteContent & {
  id: string;
  revision: number;
  scope: KnowledgeScope;
  observed: string;
  editable: boolean;
  sources: NoteSource[];
  citation: string;
};

export type NoteReader = { chatId?: string; account?: string };

export type SaveInput = {
  id?: string;
  expectedRevision?: number;
  note?: unknown;
  supersedes?: unknown;
};

export type PreparedNote = (KnowledgeNote & { replayed?: undefined }) | { replayed: NoteView };

export type ShareEffect = { action: 'memory'; resource: string };

export type SharePayload = {
  kind: 'knowledge';
  id: string;
  expectedRevision: number;
  scope: 'workspace-shared';
  content: Record<string, unknown>;
  sourceIdentities: NoteSource[];
  digest: string;
  effect: ShareEffect;
  principals: string[];
};

export type SharePolicy = {
  decide(effect: ShareEffect, principals: string[]): { decision: string };
  request(request: {
    chatId: string;
    requestKey: string;
    deadline: number;
    payload: SharePayload;
  }): { id: string };
  card(id: string):
    | {
        id: string;
        fingerprint: string;
        revision: number;
        payload: { kind?: unknown; id?: unknown; expectedRevision?: number; digest?: unknown };
      }
    | null
    | undefined;
  outcome(id: string): unknown;
};
