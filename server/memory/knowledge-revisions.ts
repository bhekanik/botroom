import { randomUUID } from 'node:crypto';

import type { Knowledge } from './knowledge.ts';

import type {
  SaveInput,
  NoteSource,
  DreamReceipt,
  PreparedNote,
  KnowledgeNote,
  KnowledgeStatus,
} from './knowledge-types.ts';

import { object, content, fields } from './knowledge-content.ts';

import { knowledgeLifecycle, knowledgeSharing } from './knowledge-state.ts';

export function knowledgePrepare(
  knowledge: Pick<
    Knowledge,
    'store' | 'records' | 'owner' | 'visible' | 'mayChange' | 'read' | 'permits' | 'encode'
  >,
  botId: string,
  input: SaveInput,
  sources: NoteSource[] = [],
  reservedId: string | null = null,
  legacyKey?: string,
  dreamReceipt?: DreamReceipt,
  { account }: { account?: string } = {},
): PreparedNote {
  knowledge.store.bot(botId);
  object(input, ['id', 'expectedRevision', 'note', 'supersedes']);
  const c = content(input.note);
  const all = knowledge.records();
  const current = input.id ? knowledge.owner(botId, input.id) : null;
  const replay = reservedId && !current && all.find((n) => n.id === reservedId);
  if (replay) {
    if (
      replay.revision === 1 &&
      replay.status === 'active' &&
      fields.every((k) => JSON.stringify(replay[k]) === JSON.stringify(c[k]))
    )
      return { replayed: knowledge.visible(botId, replay) };
    throw new Error('Capture replay is stale; current knowledge is preserved.');
  }
  if (
    current &&
    (!knowledgeLifecycle.save.from.includes(current.status) ||
      input.expectedRevision !== current.revision)
  )
    throw new Error('Knowledge revision changed or is no longer active.');
  if (!current && input.expectedRevision !== undefined && input.expectedRevision !== 0)
    throw new Error('Invalid initial revision.');
  if (
    sources.some((s) =>
      all.some(
        (n) =>
          n.botId === botId &&
          n.blockedSources.some((b) => b.chatId === s.chatId && b.entryId === s.entryId),
      ),
    )
  )
    throw new Error(
      'This known source was corrected, superseded or forgotten; automatic replay is suppressed.',
    );
  const theirs = (n: KnowledgeNote) =>
    account === undefined ||
    typeof knowledge.mayChange !== 'function' ||
    knowledge.mayChange(n, account);
  for (const link of c.links)
    knowledge.read(
      botId,
      link.id,
      account === undefined || typeof knowledge.permits !== 'function' ? undefined : { account },
    );
  const duplicate =
    legacyKey === undefined &&
    current?.legacyKey === undefined &&
    all.find(
      (n) =>
        n.id !== current?.id &&
        n.botId === botId &&
        n.status === 'active' &&
        theirs(n) &&
        (n.title.toLowerCase() === c.title.toLowerCase() ||
          sources.some((s) =>
            n.sources.some((b) => b.chatId === s.chatId && b.entryId === s.entryId),
          )),
    );
  if (duplicate)
    throw new Error(
      `Existing knowledge ${duplicate.id}; read and extend with its revision, or retain a distinctly titled contradiction.`,
    );
  if (all.filter((n) => n.botId === botId).length >= 500 && !current)
    throw new Error('Knowledge limit: 500 records per bot.');
  if ((current?.history.length as number) >= 100)
    throw new Error('Knowledge revision limit reached.');
  const now = new Date().toISOString();
  const n: KnowledgeNote = {
    ...current,
    ...c,
    id: current?.id || reservedId || randomUUID(),
    botId,
    scope: knowledgeSharing.reset.to,
    status: knowledgeLifecycle.save.to,
    revision: (current?.revision || 0) + 1,
    created: current?.created || now,
    observed: now,
    sources,
    blockedSources: [...(current?.blockedSources || []), ...(current?.sources || [])],
    history: [
      ...(current?.history || []),
      ...(current ? [knowledge.encode({ ...current, history: [] })] : []),
    ],
  };
  delete n.dreamReceipt;
  if (dreamReceipt) n.dreamReceipt = dreamReceipt;
  if (legacyKey !== undefined) n.legacyKey = legacyKey;
  if (input.supersedes)
    throw new Error(
      'Use the exact supersede action on the old revision after saving the replacement.',
    );
  return n;
}

export function knowledgeRetirement(
  knowledge: Pick<Knowledge, 'owner'>,
  botId: string,
  {
    id,
    expectedRevision,
    replacement,
  }: { id: string; expectedRevision: number; replacement?: string },
  dreamReceipt?: DreamReceipt,
): KnowledgeNote {
  const n = knowledge.owner(botId, id);
  const move = knowledgeLifecycle[replacement ? 'supersede' : 'forget'];
  if (!move.from.includes(n.status) || n.revision !== expectedRevision)
    throw new Error('Knowledge revision changed.');
  if (replacement === id) throw new Error('Cannot supersede itself.');
  n.blockedSources.push(...n.sources);
  n.sources = [];
  n.history = [];
  n.body = '';
  n.scope = knowledgeSharing.reset.to;
  n.status = move.to;
  n.revision++;
  n.observed = new Date().toISOString();
  if (dreamReceipt) n.dreamReceipt = dreamReceipt;
  if (replacement) n.links = [{ type: 'related', id: replacement }];
  return n;
}

export function knowledgeRetire(
  knowledge: Pick<Knowledge, 'owner' | 'read' | 'publish'>,
  botId: string,
  input: { id: string; expectedRevision: number; replacement?: string },
): { id: string; revision: number; status: KnowledgeStatus } {
  if (input.replacement) knowledge.read(botId, input.replacement);
  const n = knowledgeRetirement(knowledge, botId, input);
  knowledge.publish(n);
  return { id: n.id, revision: n.revision, status: n.status };
}
