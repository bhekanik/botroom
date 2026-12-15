import { fitPayload } from '../../store/index.ts';
import { sensitive } from '../../trust/index.ts';
import type { JournalEntryRow, JournalMeta, JournalPayload, Store } from '../../store/index.ts';
import type { PiEntry } from './pi-entry.ts';

type Segment = { id: string };
type RecordedRun = { id: string; requestId?: string };
export type ConversationRecordDeps = {
  store: Pick<Store, 'thread' | 'deskFor' | 'chat'>;
  journal: {
    append(
      chatId: string,
      kind: string,
      payload: JournalPayload,
      meta: JournalMeta,
    ): JournalEntryRow;
  };
  episodes: {
    current(chatId: string): Segment | null | undefined;
    open(chatId: string, title: string): Segment;
  };
  taskDelivery?: (chatId: string) => string | null | undefined;
};
type AppendMeta = {
  id: string;
  field?: string;
  authorKind: string;
  authorId?: string | null;
  runId?: string | null;
  piEntryId?: string | null;
  workItemId?: string | null;
  artifactId?: string | null;
};
export type ReplyRecord = { text: unknown; piEntryId?: string | null; origin?: string };
export type DeliveredRecord = {
  id: string;
  text: string;
  origin: string;
  runId?: string | null;
  piEntryId: string;
};
export type ResultRecord = {
  id: string;
  title?: string | null;
  text: unknown;
  origin: string;
  runId?: string | null;
  workItemId?: string | null;
};
export type HelperResultRecord = {
  requestId: string;
  task: unknown;
  status: unknown;
  reason?: unknown;
  summary: unknown;
  findings?: unknown[];
  limitations?: unknown[];
  artifacts?: Array<{ artifactId?: string | null }>;
  proposals?: unknown[];
  nextAction?: unknown;
};
export type DecisionRecord = {
  id: string;
  kind: string;
  summary: unknown;
  decision: unknown;
  account: string;
  runId?: string | null;
};
export type ConversationRecord = ReturnType<typeof createConversationRecord>;
type AnchorStore = Pick<Store, 'thread' | 'journalAnchors'>;

export function createConversationRecord({
  store,
  journal,
  episodes,
  taskDelivery = () => undefined,
}: ConversationRecordDeps) {
  const deskOf = (chatId: string | null) => {
    const thread = store.thread(chatId);
    return thread?.kind === 'desk' ? thread : null;
  };

  function append(
    chatId: string,
    kind: string,
    payload: JournalPayload,
    {
      id,
      field = 'text',
      authorKind,
      authorId = null,
      runId = null,
      piEntryId = null,
      workItemId = null,
      artifactId = null,
    }: AppendMeta,
  ) {
    const thread = deskOf(chatId);
    if (!thread) return null;
    const segment = episodes.current(chatId) ?? episodes.open(chatId, 'New chapter');
    return journal.append(chatId, kind, fitPayload(payload, field), {
      id,
      episodeId: segment.id,
      runId,
      authorKind,
      authorId,
      audience: thread.audience,
      piEntryId,
      workItemId,
      artifactId,
    });
  }

  return {
    deskOf(chatId: string): string | null {
      const delivery = taskDelivery(chatId);
      if (delivery !== undefined) return deskOf(delivery) ? delivery : null;
      const thread = store.thread(chatId);
      if (!thread) return null;
      if (thread.kind === 'desk') return chatId;
      if (!['task', 'helper'].includes(thread.kind) || typeof thread.audience !== 'string')
        return null;
      return store.deskFor(store.chat(chatId).botId, thread.audience)?.id ?? null;
    },
    reply(
      chatId: string,
      run: RecordedRun,
      { text, piEntryId = null, origin = 'message' }: ReplyRecord,
    ) {
      const body = String(text ?? '').trim();
      if (!body) return null;
      return append(
        chatId,
        'message',
        { role: 'bot', text: body, requestId: run.requestId, origin },
        {
          id: `reply-${run.id}`,
          authorKind: 'bot',
          authorId: store.chat(chatId).botId,
          runId: run.id,
          piEntryId,
        },
      );
    },
    delivered(chatId: string, { id, text, origin, runId = null, piEntryId }: DeliveredRecord) {
      return append(
        chatId,
        'message',
        { role: 'bot', text, origin },
        {
          id: `delivered-${id}`,
          authorKind: 'bot',
          authorId: store.chat(chatId).botId,
          runId,
          piEntryId,
        },
      );
    },
    result(
      chatId: string,
      { id, title = null, text, origin, runId = null, workItemId = null }: ResultRecord,
    ) {
      const body = String(text ?? '').trim();
      if (!body) return null;
      return append(
        chatId,
        'outcome',
        { origin, title, text: body },
        { id: `result-${id}`, authorKind: 'system', runId, workItemId },
      );
    },
    helperResult(
      chatId: string,
      run: RecordedRun,
      {
        requestId,
        task,
        status,
        reason = null,
        summary,
        findings = [],
        limitations = [],
        artifacts = [],
        proposals = [],
        nextAction = null,
      }: HelperResultRecord,
    ) {
      return append(
        chatId,
        'helper_result',
        { task, status, reason, summary, findings, limitations, artifacts, proposals, nextAction },
        {
          id: `helper-${requestId}`,
          field: 'summary',
          authorKind: 'system',
          runId: run.id,
          artifactId: artifacts[0]?.artifactId ?? null,
        },
      );
    },
    decision(
      chatId: string,
      { id, kind, summary, decision, account, runId = null }: DecisionRecord,
    ) {
      return append(
        chatId,
        'approval_result',
        { kind, summary, decision },
        {
          id: `decision-${kind}-${id}`,
          field: 'summary',
          authorKind: 'person',
          authorId: account,
          runId,
        },
      );
    },
  };
}

export function annotateJournal<Entry extends PiEntry>(
  store: AnchorStore,
  chatId: string,
  entries: Entry[],
): Entry[] {
  if (!Array.isArray(entries) || !entries.length || store.thread(chatId)?.kind !== 'desk')
    return entries;
  const runIds = [
    ...new Set(
      entries
        .filter((entry) => entry.kind === 'botroom.input' && typeof entry.data?.runId === 'string')
        .map((entry) => entry.data!.runId!),
    ),
  ];
  const piEntryIds = entries
    .filter((entry) => (entry.model ?? []).some((message) => message.role === 'assistant'))
    .map((entry) => String(entry.id));
  const anchors = store.journalAnchors(chatId, { runIds, piEntryIds });
  if (!anchors.length) return entries;
  const byRun = new Map<string | null | undefined, string>();
  for (const row of anchors)
    if (row.piEntryId === null && row.authorKind !== 'bot' && !byRun.has(row.runId))
      byRun.set(row.runId, row.id);
  const byPi = new Map(
    anchors.filter((row) => row.piEntryId !== null).map((row) => [row.piEntryId, row.id]),
  );
  return entries.map((entry) => {
    const id =
      entry.kind === 'botroom.input' ? byRun.get(entry.data?.runId) : byPi.get(String(entry.id));
    return id ? { ...entry, journalEntryId: id } : entry;
  });
}

export function journalIdOf(store: AnchorStore, chatId: string, entry: PiEntry): string | null {
  return annotateJournal(store, chatId, [entry])[0]?.journalEntryId ?? null;
}

export function journalCursor(
  store: Pick<Store, 'journalEntry'>,
  chatId: string,
  journalId: string,
): { entry: string } | { around: string } | null {
  const row = store.journalEntry(journalId);
  if (!row || row.chatId !== chatId) return null;
  if (row.piEntryId) return { entry: String(row.piEntryId) };
  return row.runId ? { around: row.runId } : null;
}

export const asked = (what: unknown, ...more: unknown[]): string => {
  const text = [what, ...more].filter(Boolean).join(' · ').slice(0, 400);
  return sensitive(text) ? 'A request that held credential material' : text;
};
