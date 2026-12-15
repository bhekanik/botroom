import type { KnowledgeNote } from './knowledge-types.ts';

import type { Knowledge } from './knowledge.ts';

import { hash, object, fields, opaque } from './knowledge-content.ts';

import { KNOWLEDGE_SCOPES, KNOWLEDGE_STATUSES } from './knowledge-state.ts';

export const knowledgeInvariants = Object.freeze({
  tombstone: Object.freeze({
    message: 'Retired knowledge must be a private body-free tombstone.',
    holds: (note: KnowledgeNote) =>
      note.status === 'active' ||
      (note.body === '' &&
        !note.history.length &&
        !note.sources.length &&
        note.scope === 'private'),
  }),
  reviewed: Object.freeze({
    message: 'Shared knowledge requires its canonical exact review receipt.',
    holds: (note: KnowledgeNote) => note.scope !== 'shared' || !!note.reviewReceipt,
  }),
});

export function knowledgeLegacyId(botId: string, key: string): string {
  const h = hash(JSON.stringify([botId, key]));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function knowledgeEncode(note: KnowledgeNote): string {
  const { body, ...metadata } = note;
  return `---\n${JSON.stringify(metadata)}\n---\n${body}\n`;
}

export function knowledgeDecode(
  knowledge: Pick<Knowledge, 'store' | 'legacyId' | 'decode'>,
  markdown: unknown,
): KnowledgeNote {
  if (typeof markdown !== 'string' || Buffer.byteLength(markdown) > 1024 * 1024)
    throw new Error('Invalid knowledge file size.');
  const match = /^---\n([^\n]+)\n---\n([\s\S]*)\n$/.exec(markdown);
  if (!match) throw new Error('Invalid portable knowledge Markdown.');
  const note = JSON.parse(match[1]!) as KnowledgeNote;
  object(note, [
    ...fields.filter((k) => k !== 'body'),
    'id',
    'botId',
    'revision',
    'scope',
    'status',
    'legacyKey',
    'sources',
    'blockedSources',
    'created',
    'observed',
    'history',
    'reviewReceipt',
    'dreamReceipt',
  ]);
  if (note.dreamReceipt) {
    object(note.dreamReceipt, ['id', 'hash']);
    if (
      typeof note.dreamReceipt.id !== 'string' ||
      note.dreamReceipt.id.length > 100 ||
      !/^[a-f0-9]{64}$/.test(note.dreamReceipt.hash)
    )
      throw new Error('Invalid dream receipt.');
  }
  if (
    !opaque.test(note.id) ||
    !opaque.test(note.botId) ||
    !Number.isSafeInteger(note.revision) ||
    note.revision < 1 ||
    !KNOWLEDGE_SCOPES.includes(note.scope) ||
    !KNOWLEDGE_STATUSES.includes(note.status) ||
    !Array.isArray(note.sources) ||
    !Array.isArray(note.blockedSources) ||
    !Array.isArray(note.history) ||
    note.history.length > 100
  )
    throw new Error('Invalid knowledge metadata.');
  knowledge.store.bot(note.botId);
  for (const source of [...note.sources, ...note.blockedSources]) {
    object(source, ['chatId', 'entryId', 'timestamp']);
    if (
      typeof source.chatId !== 'string' ||
      source.chatId.length > 160 ||
      !(
        (typeof source.entryId === 'string' && source.entryId.length <= 160) ||
        Number.isSafeInteger(source.entryId)
      ) ||
      (source.timestamp !== null && !Number.isFinite(source.timestamp))
    )
      throw new Error('Invalid source identity.');
    if (knowledge.store.chat(source.chatId).botId !== note.botId)
      throw new Error('Source belongs to another bot.');
  }
  note.body = match[2]!;
  if (typeof note.title !== 'string' || note.title.length > 120 || note.body.length > 8000)
    throw new Error('Invalid knowledge content bounds.');
  if (!Number.isFinite(Date.parse(note.created)) || !Number.isFinite(Date.parse(note.observed)))
    throw new Error('Invalid observation timestamp.');
  if (
    typeof note.confidence !== 'number' ||
    !Number.isFinite(note.confidence) ||
    note.confidence < 0 ||
    note.confidence > 1
  )
    throw new Error('Invalid canonical confidence.');
  for (const key of ['eventTime', 'validFrom', 'validUntil'] as const)
    if (
      note[key] !== null &&
      (typeof note[key] !== 'string' ||
        note[key].length > 40 ||
        !Number.isFinite(Date.parse(note[key])))
    )
      throw new Error('Invalid canonical time.');
  if (note.validFrom && note.validUntil && Date.parse(note.validFrom) > Date.parse(note.validUntil))
    throw new Error('Invalid canonical validity interval.');
  if (note.sources.length > 100 || note.blockedSources.length > 1000)
    throw new Error('Too many knowledge sources.');
  if (
    !['fact', 'concept', 'project', 'synthesis'].includes(note.type) ||
    !['observation', 'inference', 'commitment'].includes(note.claim) ||
    !['ordinary', 'sensitive'].includes(note.sensitivity)
  )
    throw new Error('Invalid canonical classification.');
  if (
    !Array.isArray(note.tags) ||
    note.tags.length > 16 ||
    note.tags.some((t) => typeof t !== 'string' || t.length > 100) ||
    !Array.isArray(note.links) ||
    note.links.length > 16
  )
    throw new Error('Invalid canonical tags/links.');
  for (const link of note.links) {
    object(link, ['type', 'id']);
    if (
      !opaque.test(link.id) ||
      !['related', 'supports', 'contradicts', 'supersedes'].includes(link.type)
    )
      throw new Error('Invalid canonical link.');
  }
  if (
    note.legacyKey !== undefined &&
    (typeof note.legacyKey !== 'string' || note.legacyKey.length > 120)
  )
    throw new Error('Invalid legacy identity.');
  if (note.legacyKey !== undefined && note.id !== knowledge.legacyId(note.botId, note.legacyKey))
    throw new Error('Legacy key identity mismatch.');
  if (!knowledgeInvariants.tombstone.holds(note))
    throw new Error(knowledgeInvariants.tombstone.message);
  if (note.reviewReceipt) {
    object(note.reviewReceipt, ['id', 'fingerprint', 'revision', 'reviewedAt']);
    if (
      !opaque.test(note.reviewReceipt.id) ||
      !/^[a-f0-9]{64}$/.test(note.reviewReceipt.fingerprint) ||
      !Number.isSafeInteger(note.reviewReceipt.revision) ||
      !Number.isFinite(note.reviewReceipt.reviewedAt)
    )
      throw new Error('Invalid exact review receipt.');
  }
  if (!knowledgeInvariants.reviewed.holds(note))
    throw new Error(knowledgeInvariants.reviewed.message);
  for (const revision of note.history) {
    if (typeof revision !== 'string') throw new Error('Invalid revision history.');
    const header = /^---\n([^\n]+)\n/.exec(revision);
    if (!header || (JSON.parse(header[1]!) as { history?: unknown[] }).history?.length !== 0)
      throw new Error('Nested revision histories are not supported.');
    const prior = knowledge.decode(revision);
    if (prior.id !== note.id || prior.botId !== note.botId || prior.revision >= note.revision)
      throw new Error('Invalid revision identity.');
  }
  return note;
}
