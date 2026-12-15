import { sensitive } from '../trust/index.ts';
import { lastUserEntry, journalIdOf } from '../conversation/index.ts';
import type { Privacy } from '../access/index.ts';
import type { ChatRow, Store } from '../store/index.ts';
import type { Knowledge, NoteSource } from './knowledge.ts';
import type { PiEntry } from './pi-entry.ts';

export type SourceRef = { chatId: string; entryId: string | number };
type HeldCitation = {
  journalEntryId: string;
  text: string;
  at: number;
  compactionId: string | null;
};
export type RecalledSource = {
  source: NoteSource | undefined;
  body: string;
  citation: string;
  compactionId?: string | null;
};
type RecallDeps = {
  store: Store;
  monitor: (chatId: string) => Promise<{ entries: PiEntry[] }>;
  privacy: Pick<Privacy, 'chatAudience' | 'canSeeChat'>;
  citations: {
    original(chatId: string, journalId: unknown): HeldCitation | null;
    missing(chatId: string, journalId?: unknown): { message: string };
  };
  knowledge: Knowledge;
  policy: {
    decide(
      effect: { action: string; resource: string },
      principals: string[],
    ): { decision: string };
  };
};

export function createRecall({
  store,
  monitor,
  privacy,
  citations,
  knowledge,
  policy,
}: RecallDeps) {
  async function knowledgeSources(
    chat: Pick<ChatRow, 'id' | 'botId'>,
    source?: SourceRef,
  ): Promise<NoteSource[]> {
    if (!source) {
      const entries = (await monitor(chat.id)).entries || [];
      const entry = lastUserEntry(entries);
      if (!entry) throw new Error('No committed user source is available for capture.');
      source = { chatId: chat.id, entryId: entry.id };
    }
    if (Object.keys(source).some((k) => !['chatId', 'entryId'].includes(k)))
      throw new Error('Unsupported source fields.');
    const origin = store.chat(source.chatId);
    if (origin.botId !== chat.botId) throw new Error('Private source belongs to another bot.');
    if (
      ![...privacy.chatAudience(chat.id)].every((account) => privacy.canSeeChat(account, origin.id))
    )
      throw new Error('Private source belongs to another bot.');
    const held = citations.original(origin.id, source.entryId);
    if (held) return [{ chatId: origin.id, entryId: held.journalEntryId, timestamp: held.at }];
    const entry = (await monitor(origin.id)).entries.find(
      (e) => e.id === (source as SourceRef).entryId,
    );
    if (!entry)
      throw new Error(
        `Source entry not found; ${citations.missing(origin.id, source.entryId).message}`,
      );
    const timestamps = (entry.model || []).map((m) => m.timestamp).filter(Number.isFinite);
    return [
      {
        chatId: origin.id,
        entryId: journalIdOf(store, origin.id, entry) ?? entry.id,
        timestamp: timestamps[0] ?? null,
      },
    ];
  }
  async function knowledgeCaptureSources(
    chat: Pick<ChatRow, 'id' | 'botId'>,
    source?: 'current' | SourceRef,
  ): Promise<NoteSource[]> {
    if (source !== undefined && source !== 'current') {
      if (
        !source ||
        typeof source !== 'object' ||
        Array.isArray(source) ||
        Object.keys(source).length !== 2 ||
        Object.keys(source).some((k) => !['chatId', 'entryId'].includes(k))
      )
        throw new Error(
          'Use source: "current", omit source for this current request, or provide exactly {chatId,entryId} from a committed source.',
        );
      if (source.chatId === 'current' || source.entryId === 'current') {
        if (source.chatId !== 'current' || source.entryId !== 'current')
          throw new Error(
            'Do not mix current selectors with explicit source IDs. Use source: "current" or omit source only if this current request is the intended source; otherwise provide both exact committed IDs. No fallback was applied.',
          );
        source = 'current';
      }
    }
    try {
      return await knowledgeSources(chat, source === 'current' ? undefined : source);
    } catch (error) {
      if (
        source !== undefined &&
        source !== 'current' &&
        /^(Chat not found\.|Source entry not found;)/.test((error as Error).message)
      )
        throw new Error(
          'The supplied source identity was not found; no current-source fallback was applied. If this current request is the intended source, retry remember with source: "current" or omit source. For an older source, inspect and supply its exact committed chatId/entryId.',
        );
      throw error;
    }
  }
  async function recallSource(
    chat: ChatRow,
    id: string,
    source: SourceRef,
  ): Promise<RecalledSource> {
    if (
      policy.decide({ action: 'inspect', resource: 'knowledge_source' }, [
        ...chat.lineage,
        chat.botId,
      ]).decision !== 'allow'
    )
      throw new Error('Source recall blocked by policy.');
    const note = knowledge.read(chat.botId, id, { chatId: chat.id });
    if (!note.sources.some((s) => s.chatId === source.chatId && s.entryId === source.entryId))
      throw new Error('Source is not eligible in this bot scope.');
    await knowledgeSources(chat, source);
    const held = citations.original(source.chatId, source.entryId);
    const entry = held
      ? null
      : (await monitor(source.chatId)).entries.find((e) => e.id === source.entryId);
    if (!held && !entry)
      throw new Error(`Source entry not found; ${citations.missing(source.chatId).message}`);
    const body = held
      ? held.text.slice(0, 4000)
      : (entry?.model || [])
          .filter((m) => ['user', 'assistant'].includes(m.role))
          .map((m) =>
            typeof m.content === 'string'
              ? m.content
              : (m.content || [])
                  .filter((c) => c.type === 'text')
                  .map((c) => c.text)
                  .join('\n'),
          )
          .join('\n')
          .slice(0, 4000);
    if (sensitive(body))
      throw new Error('Recognizable credential material withheld from source recall.');
    if (
      policy.decide({ action: 'inspect', resource: 'knowledge_source' }, [
        ...chat.lineage,
        chat.botId,
      ]).decision !== 'allow'
    )
      throw new Error('Source policy changed before recall.');
    if (
      !knowledge
        .read(chat.botId, id, { chatId: chat.id })
        .sources.some((s) => s.chatId === source.chatId && s.entryId === source.entryId)
    )
      throw new Error('Source eligibility changed.');
    const recalled: RecalledSource = {
      source: note.sources.find((s) => s.chatId === source.chatId && s.entryId === source.entryId),
      body,
      citation: note.citation,
    };
    if (held) recalled.compactionId = held.compactionId;
    return recalled;
  }
  return { knowledgeSources, knowledgeCaptureSources, recallSource };
}
