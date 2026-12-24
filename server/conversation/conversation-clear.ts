import { CLEARED_ENTRY, conversationChats } from '../store/index.ts';
import {
  CHAT_COLUMNS,
  RUN_COLUMNS,
  CLEARED,
  PARTIAL,
  CHILD_ROWS,
  quote,
} from './conversation-clear-tables.ts';
export {
  CHAT_COLUMNS,
  RUN_COLUMNS,
  CLEARED,
  PARTIAL,
  CHILD_ROWS,
  unclassifiedTables,
} from './conversation-clear-tables.ts';
import { helperReportFile } from '../tools/index.ts';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export type ClearedRows = {
  chatIds: string[];
  descendantIds: string[];
  runIds: string[];
  attachmentIds: string[];
  eventIds: number[];
  removed: Record<string, number>;
};
type NameRow = { name: string };
type IdRow = { id: string };
type PiTransaction = {
  all(sql: string, ...values: unknown[]): Promise<Array<Record<string, unknown>>>;
  run(sql: string, ...values: unknown[]): Promise<unknown>;
};
type PiDatabase = { transaction(work: (tx: PiTransaction) => Promise<void>): Promise<unknown> };

export class ConversationClearError extends Error {
  declare code: string;
  constructor(code: string) {
    super(code);
    this.name = 'ConversationClearError';
    this.code = code;
  }
}

const marks = (ids: readonly unknown[]) => ids.map(() => '?').join(',');

const batches = <Item>(ids: readonly Item[], size = 400): Item[][] => {
  const out: Item[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
};

export function clearedAt(db: DatabaseSync, chatId: string): number {
  if (
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='application_operation_receipts'",
      )
      .get()
  )
    return 0;
  return (
    (
      db
        .prepare(
          "SELECT MAX(created) AS at FROM application_operation_receipts WHERE operation='conversation.clear' AND status='succeeded' AND json_extract(result,'$.chatId')=?",
        )
        .get(chatId) as { at: number | null }
    ).at ?? 0
  );
}

export function clearRows(db: DatabaseSync, { rootId }: { rootId: string }): ClearedRows {
  const ownTransaction = !db.isTransaction;
  if (ownTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    const exists = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as NameRow[]).map(
        (row) => row.name,
      ),
    );
    const columnsOf = (table: string) =>
      new Set(
        (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as NameRow[]).map(
          (row) => row.name,
        ),
      );
    const chatIds = conversationChats(db, rootId);
    if (!chatIds.includes(rootId)) throw new ConversationClearError('conversation_not_found');
    const descendantIds = chatIds.filter((id) => id !== rootId);
    const runIds = batches(chatIds).flatMap((batch) =>
      (
        db.prepare(`SELECT id FROM runs WHERE chatId IN (${marks(batch)})`).all(...batch) as IdRow[]
      ).map((row) => row.id),
    );
    const attachmentIds = exists.has('attachments')
      ? batches(chatIds).flatMap((batch) =>
          (
            db
              .prepare(`SELECT id FROM attachments WHERE chatId IN (${marks(batch)})`)
              .all(...batch) as IdRow[]
          ).map((row) => row.id),
        )
      : [];
    const removed: Record<string, number> = {};
    const count = (table: string, result: { changes: number | bigint }) => {
      if (result.changes) removed[table] = (removed[table] ?? 0) + (result.changes as number);
    };
    const deleteWhere = (
      table: string,
      column: string,
      ids: readonly SQLInputValue[],
      extra = '',
    ) => {
      for (const batch of batches(ids))
        count(
          table,
          db
            .prepare(
              `DELETE FROM ${quote(table)} WHERE ${quote(column)} IN (${marks(batch)})${extra}`,
            )
            .run(...batch),
        );
    };

    const cleared = new Set<string | undefined>(chatIds);
    const readsCleared = (window: string) => {
      try {
        const sources: unknown = JSON.parse(window);
        return (
          Array.isArray(sources) &&
          sources.some((source: { chatId?: string } | null) => cleared.has(source?.chatId))
        );
      } catch {
        return false;
      }
    };
    const dreamJobs = exists.has('dream_jobs')
      ? (
          db.prepare('SELECT id, window FROM dream_jobs WHERE window IS NOT NULL').all() as Array<{
            id: string;
            window: string;
          }>
        )
          .filter((job) => readsCleared(job.window))
          .map((job) => job.id)
      : [];

    const childIds = CHILD_ROWS.filter(
      ({ parent, child }) => exists.has(parent) && exists.has(child),
    ).map((spec) => {
      const cols = columnsOf(spec.parent);
      const clauses = [
        ...CHAT_COLUMNS.filter((c) => cols.has(c)).map((c): [string, string[]] => [c, chatIds]),
        ...RUN_COLUMNS.filter((c) => cols.has(c)).map((c): [string, string[]] => [c, runIds]),
      ].filter(([, ids]) => ids.length);
      const kept = PARTIAL[spec.parent]?.keep;
      const ids = clauses.flatMap(([column, values]) =>
        batches(values).flatMap((batch) =>
          (
            db
              .prepare(
                `SELECT ${quote(spec.key)} AS id FROM ${quote(spec.parent)} WHERE ${quote(column)} IN (${marks(batch)})${kept ? ` AND NOT (${kept})` : ''}`,
              )
              .all(...batch) as IdRow[]
          ).map((row) => row.id),
        ),
      );
      return {
        ...spec,
        ids: [...new Set([...ids, ...(spec.parent === 'dream_jobs' ? dreamJobs : [])])],
      };
    });
    const jobFiles =
      exists.has('artifacts') &&
      exists.has('execution_jobs') &&
      childIds.some((spec) => spec.parent === 'execution_jobs' && spec.ids.length)
        ? [...new Set(childIds.find((spec) => spec.parent === 'execution_jobs')!.ids)].flatMap(
            (job) =>
              (db.prepare('SELECT id FROM artifacts WHERE jobId=?').all(job) as IdRow[]).map(
                (row) => row.id,
              ),
          )
        : [];
    const proposals = exists.has('skill_proposals')
      ? batches(chatIds).flatMap((batch) =>
          (
            db
              .prepare(`SELECT id FROM skill_proposals WHERE chatId IN (${marks(batch)})`)
              .all(...batch) as IdRow[]
          ).map((row) => row.id),
        )
      : [];
    const events = exists.has('attention_events')
      ? batches(chatIds).flatMap(
          (batch) =>
            db
              .prepare(`SELECT id, chatId FROM attention_events WHERE chatId IN (${marks(batch)})`)
              .all(...batch) as Array<{ id: number | string; chatId: string }>,
        )
      : [];

    const tables: Array<{ table: string; keep?: string }> = [
      ...Object.keys(CLEARED).map((table) => ({ table })),
      ...Object.entries(PARTIAL).map(([table, { keep }]) => ({ table, keep })),
    ];
    for (const { table, keep } of tables) {
      if (!exists.has(table)) continue;
      const cols = columnsOf(table);
      const extra = keep ? ` AND NOT (${keep})` : '';
      for (const column of CHAT_COLUMNS)
        if (cols.has(column)) deleteWhere(table, column, chatIds, extra);
      for (const column of RUN_COLUMNS)
        if (cols.has(column)) deleteWhere(table, column, runIds, extra);
    }
    for (const { child, column, ids } of childIds)
      if (ids.length && exists.has(child)) deleteWhere(child, column, ids);
    if (dreamJobs.length) deleteWhere('dream_jobs', 'id', dreamJobs);
    if (exists.has('helper_runs')) deleteWhere('helper_runs', 'childChatId', chatIds);
    if (exists.has('artifacts')) deleteWhere('artifacts', 'jobId', chatIds.map(helperReportFile));
    if (jobFiles.length) {
      for (const batch of batches(jobFiles))
        count(
          'artifacts',
          db
            .prepare(
              `DELETE FROM artifacts WHERE id IN (${marks(batch)}) AND id NOT IN (SELECT artifactId FROM artifact_saves)`,
            )
            .run(...batch),
        );
    }

    if (exists.has('records_fts')) {
      const gone = [
        ...jobFiles.filter((id) => !db.prepare('SELECT 1 FROM artifacts WHERE id=?').get(id)),
        ...proposals,
      ];
      for (const batch of batches(gone))
        count(
          'records_fts',
          db
            .prepare(
              `DELETE FROM records_fts WHERE kind IN ('artifact','proposal') AND ref IN (${marks(batch)})`,
            )
            .run(...batch),
        );
    }

    if (exists.has('dream_progress')) deleteWhere('dream_progress', 'lastChat', chatIds);
    if (exists.has('wake_runs')) {
      for (const batch of batches(chatIds))
        count(
          'wake_runs',
          db
            .prepare(
              `UPDATE wake_runs SET content=NULL, reply=NULL, error=NULL WHERE deskChatId IN (${marks(batch)})`,
            )
            .run(...batch),
        );
    }
    if (exists.has('heartbeat_runs')) {
      for (const batch of batches(chatIds))
        count(
          'heartbeat_runs',
          db
            .prepare(
              `UPDATE heartbeat_runs SET summary=NULL, error=NULL, failureSignature=NULL WHERE deskChatId IN (${marks(batch)}) OR taskChatId IN (${marks(batch)})`,
            )
            .run(...batch, ...batch),
        );
    }
    if (exists.has('bot_heartbeats')) {
      for (const batch of batches(chatIds))
        count(
          'bot_heartbeats',
          db
            .prepare(
              `UPDATE bot_heartbeats SET lastSummary=NULL, lastSummaryTainted=0, pendingDeliveryJson=NULL WHERE botId IN (SELECT botId FROM chats WHERE id IN (${marks(batch)}) AND parentId IS NULL)`,
            )
            .run(...batch),
        );
    }

    for (const batch of batches(chatIds))
      db.prepare(`UPDATE chats SET title='' WHERE id IN (${marks(batch)})`).run(...batch);
    if (ownTransaction) db.exec('COMMIT');
    return {
      chatIds,
      descendantIds,
      runIds,
      attachmentIds,
      eventIds: events.map((event) => Number(event.id)),
      removed,
    };
  } catch (error) {
    if (ownTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

const KEPT_TASK_FIELDS = [
  'id',
  'conversationId',
  'kind',
  'version',
  'owner',
  'startedAt',
  'endedAt',
]
  .map((field) => `'${field}', json_extract(record,'$.${field}')`)
  .join(', ');
const ERASED_TASK = JSON.stringify({
  input: {},
  background: false,
  abortRequested: false,
  state: { status: 'terminal', outcome: { status: 'completed', result: {} } },
});

export async function clearPiConversation(
  database: PiDatabase,
  rootId: string,
  childIds: readonly string[] = [],
): Promise<void> {
  await database.transaction(async (tx) => {
    const ids = (list: readonly unknown[]) => `(${marks(list)})`;
    const piId = (id: string) => String(Number.isFinite(Number(id)) ? Number(id) : id);
    const listed = new Set([rootId, ...childIds].map(piId));
    const conversations = new Set(listed);
    const tasks = new Set<string>();
    for (let grew = true; grew;) {
      grew = false;
      const known = [...conversations];
      for (const row of await tx.all(
        `SELECT id FROM tasks WHERE conversation_id IN ${ids(known)}`,
        ...known,
      ))
        tasks.add(String(row.id));
      const taskIds = [...tasks];
      const owned = await tx.all(
        `SELECT id FROM conversations WHERE owner_conversation_id IN ${ids(known)}${taskIds.length ? ` OR owner_task_id IN ${ids(taskIds)}` : ''}`,
        ...known,
        ...taskIds,
      );
      for (const row of owned)
        if (!conversations.has(String(row.id))) {
          conversations.add(String(row.id));
          grew = true;
        }
    }
    const ancestors = new Set<string>();
    let owners = (
      await tx.all(
        `SELECT owner_task_id AS id FROM conversations WHERE owner_task_id IS NOT NULL AND id IN ${ids([...listed])}`,
        ...listed,
      )
    ).map((row) => String(row.id));
    while ((owners = owners.filter((id) => tasks.has(id) && !ancestors.has(id))).length) {
      for (const id of owners) ancestors.add(id);
      owners = (
        await tx.all(
          `SELECT json_extract(record,'$.owner') AS id FROM tasks WHERE json_extract(record,'$.owner') IS NOT NULL AND id IN ${ids(owners)}`,
          ...owners,
        )
      ).map((row) => String(row.id));
    }
    const kept = [...ancestors];
    const all = [...conversations],
      taskIds = [...tasks],
      unlisted = all.filter((id) => !listed.has(id));
    const scopes = [
      ...(unlisted.length
        ? [{ where: `scope_kind='conversation' AND owner_id IN ${ids(unlisted)}`, args: unlisted }]
        : []),
      ...(taskIds.length
        ? [{ where: `scope_kind='task' AND owner_id IN ${ids(taskIds)}`, args: taskIds }]
        : []),
    ];
    const documents = scopes.length
      ? (
          await tx.all(
            `SELECT id FROM documents WHERE ${scopes.map((scope) => `(${scope.where})`).join(' OR ')}`,
            ...scopes.flatMap((scope) => scope.args),
          )
        ).map((row) => String(row.id))
      : [];
    const markers = (
      await tx.all(
        `SELECT MAX(id) AS id FROM entries WHERE head IS NOT NULL AND json_extract(record,'$.kind')=? AND conversation_id IN ${ids([...listed])} GROUP BY conversation_id`,
        CLEARED_ENTRY,
        ...listed,
      )
    ).map((row) => String(row.id));
    const entries = (
      await tx.all(`SELECT id FROM entries WHERE conversation_id IN ${ids(all)}`, ...all)
    )
      .map((row) => String(row.id))
      .filter((id) => !markers.includes(id));
    const submissions = (
      await tx.all(`SELECT id FROM submissions WHERE conversation_id IN ${ids(all)}`, ...all)
    ).map((row) => String(row.id));
    if (documents.length) {
      await tx.run(
        `DELETE FROM document_revisions WHERE document_id IN ${ids(documents)}`,
        ...documents,
      );
      await tx.run(`DELETE FROM documents WHERE id IN ${ids(documents)}`, ...documents);
    }
    await tx.run(
      `DELETE FROM entries WHERE conversation_id IN ${ids(all)} AND id NOT IN ${ids(markers)}`,
      ...all,
      ...markers,
    );
    if (kept.length)
      await tx.run(
        `UPDATE tasks SET abort_requested=0, record=json_patch(?, json_object(${KEPT_TASK_FIELDS})) WHERE id IN ${ids(kept)}`,
        ERASED_TASK,
        ...kept,
      );
    await tx.run(
      `DELETE FROM tasks WHERE conversation_id IN ${ids(all)} AND id NOT IN ${ids(kept)}`,
      ...all,
      ...kept,
    );
    await tx.run(`DELETE FROM submissions WHERE conversation_id IN ${ids(all)}`, ...all);
    if (unlisted.length)
      await tx.run(`DELETE FROM conversations WHERE id IN ${ids(unlisted)}`, ...unlisted);
    const records = [
      ...unlisted,
      ...taskIds.filter((id) => !ancestors.has(id)),
      ...documents,
      ...entries,
      ...submissions,
    ];
    for (let i = 0; i < records.length; i += 500) {
      const batch = records.slice(i, i + 500);
      await tx.run(`DELETE FROM record_ids WHERE id IN ${ids(batch)}`, ...batch);
    }
  });
}
