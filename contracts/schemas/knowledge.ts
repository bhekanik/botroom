import { z } from './schema.ts';
import type {
  KnowledgeNote as Note,
  KnowledgeNotes as Notes,
  KnowledgeExport as Export,
  KnowledgeRetired as Retired,
  KnowledgeShareRequested as ShareRequested,
  KnowledgeIndexed as Indexed,
} from '../generated/api-types.generated.ts';

const SourceView = z.looseObject({
  chatId: z.string(),
  entryId: z.union([z.string(), z.number().int().safe()]),
  timestamp: z.number().nullable(),
});
const Content = {
  title: z.string(),
  body: z.string(),
  type: z.string(),
  tags: z.array(z.string()),
  links: z.array(z.looseObject({ type: z.string(), id: z.string() })),
  claim: z.string(),
  eventTime: z.string().nullable(),
  validFrom: z.string().nullable(),
  validUntil: z.string().nullable(),
  confidence: z.number(),
  sensitivity: z.string(),
};
export const KnowledgeNote = z.looseObject({
  ...Content,
  id: z.string().min(1),
  revision: z.number().int(),
  scope: z.string(),
  observed: z.string(),
  editable: z.boolean(),
  sources: z.array(SourceView),
  citation: z.string(),
});
export const KnowledgeNotes = z.object({ notes: z.array(KnowledgeNote) });
export const KnowledgeSearchQuery = z.strictObject({ q: z.string().optional() });

export const KnowledgeSource = z.strictObject({
  entryId: z.union([z.string().min(1), z.number().int().safe()]),
});
export const KnowledgeSave = z.strictObject({
  id: z.string().min(1).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  note: z.record(z.string(), z.unknown()),
  source: KnowledgeSource.optional(),
});
export const KnowledgeForget = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  replacement: z.string().optional(),
});
export const KnowledgeShare = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  requestId: z.string().min(1).max(160),
});
export const KnowledgeRestore = z.strictObject({ bundle: z.unknown() });
export const KnowledgeExport = z.looseObject({ version: z.literal(1), notes: z.array(z.string()) });
export const KnowledgeRetired = z.looseObject({
  id: z.string().min(1),
  revision: z.number().int(),
  status: z.enum(['forgotten', 'superseded']),
});
export const KnowledgeShareRequested = z.looseObject({
  id: z.string().min(1),
  chatId: z.string().min(1),
  requestKey: z.string().min(1),
  fingerprint: z.string().min(1),
  revision: z.number().int(),
  status: z.string(),
  deadline: z.number(),
  created: z.number(),
  payload: z.looseObject({
    kind: z.literal('knowledge'),
    id: z.string().min(1),
    expectedRevision: z.number().int().nonnegative(),
    scope: z.literal('workspace-shared'),
    content: z.looseObject(Content),
    sourceIdentities: z.array(SourceView),
    digest: z.string().min(1),
    effect: z.looseObject({ action: z.literal('memory'), resource: z.literal('knowledge_share') }),
    principals: z.array(z.string()),
  }),
});
export const KnowledgeIndexed = z.looseObject({ indexed: z.number().int().nonnegative() });

export function parseKnowledgeNote(input: unknown): Note {
  const result = KnowledgeNote.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the note. Reload notes before trying again.');
  return result.data;
}
export function parseKnowledgeNotes(input: unknown): Notes {
  const result = KnowledgeNotes.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load these notes. Try again.');
  return result.data;
}
export function parseKnowledgeExport(input: unknown): Export {
  const result = KnowledgeExport.safeParse(input);
  if (!result.success) throw new Error('Couldn’t prepare your notes download. Try again.');
  return result.data;
}
export function parseKnowledgeRetired(input: unknown): Retired {
  const result = KnowledgeRetired.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the retired note. Reload notes before trying again.');
  return result.data;
}
export function parseKnowledgeShareRequested(input: unknown): ShareRequested {
  const result = KnowledgeShareRequested.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the sharing review. Reload the chat before trying again.');
  return result.data;
}
export function parseKnowledgeIndexed(input: unknown): Indexed {
  const result = KnowledgeIndexed.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the notes index. Reload notes before trying again.');
  return result.data;
}
