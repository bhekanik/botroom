export const CLEARED_ENTRY = 'botroom.cleared';

type PiRow = Record<string, unknown>;
type PiTransaction = {
  all(sql: string, ...values: unknown[]): Promise<PiRow[]>;
  run(sql: string, ...values: unknown[]): Promise<unknown>;
};
type PiDatabase = {
  transaction(work: (tx: PiTransaction) => Promise<void>): Promise<unknown>;
  get(sql: string, ...values: unknown[]): Promise<PiRow | undefined>;
};

export async function deletePiConversations(
  database: PiDatabase,
  conversationIds: readonly unknown[],
): Promise<void> {
  if (!conversationIds.length) return;
  await database.transaction(async (tx) => {
    const marks = (ids: readonly unknown[]) => ids.map(() => '?').join(',');
    const conversations = new Set(conversationIds.map(String));
    const tasks = new Set<string>();
    for (let grew = true; grew;) {
      grew = false;
      const ids = [...conversations];
      for (const row of await tx.all(
        `SELECT id FROM tasks WHERE conversation_id IN (${marks(ids)})`,
        ...ids,
      ))
        tasks.add(String(row.id));
      const taskIds = [...tasks];
      const owned = await tx.all(
        `SELECT id FROM conversations WHERE owner_conversation_id IN (${marks(ids)})${taskIds.length ? ` OR owner_task_id IN (${marks(taskIds)})` : ''}`,
        ...ids,
        ...taskIds,
      );
      for (const row of owned)
        if (!conversations.has(String(row.id))) {
          conversations.add(String(row.id));
          grew = true;
        }
    }
    const ids = [...conversations],
      taskIds = [...tasks];
    const documents = (
      await tx.all(
        `SELECT id FROM documents WHERE (scope_kind='conversation' AND owner_id IN (${marks(ids)}))${taskIds.length ? ` OR (scope_kind='task' AND owner_id IN (${marks(taskIds)}))` : ''}`,
        ...ids,
        ...taskIds,
      )
    ).map((row) => String(row.id));
    const entries = (
      await tx.all(`SELECT id FROM entries WHERE conversation_id IN (${marks(ids)})`, ...ids)
    ).map((row) => String(row.id));
    const submissions = (
      await tx.all(`SELECT id FROM submissions WHERE conversation_id IN (${marks(ids)})`, ...ids)
    ).map((row) => String(row.id));
    if (documents.length) {
      await tx.run(
        `DELETE FROM document_revisions WHERE document_id IN (${marks(documents)})`,
        ...documents,
      );
      await tx.run(`DELETE FROM documents WHERE id IN (${marks(documents)})`, ...documents);
    }
    for (const table of ['entries', 'tasks', 'submissions'])
      await tx.run(`DELETE FROM ${table} WHERE conversation_id IN (${marks(ids)})`, ...ids);
    await tx.run(`DELETE FROM conversations WHERE id IN (${marks(ids)})`, ...ids);
    const records = [...ids, ...taskIds, ...documents, ...entries, ...submissions];
    for (let i = 0; i < records.length; i += 500) {
      const batch = records.slice(i, i + 500);
      await tx.run(`DELETE FROM record_ids WHERE id IN (${marks(batch)})`, ...batch);
    }
  });
}

export async function piBusy(
  database: PiDatabase,
  conversationIds: readonly unknown[],
): Promise<boolean> {
  if (!conversationIds.length) return false;
  const marks = conversationIds.map(() => '?').join(',');
  return !!(await database.get(
    `SELECT 1 AS busy FROM tasks WHERE conversation_id IN (${marks}) AND status <> 'terminal' LIMIT 1`,
    ...conversationIds.map(String),
  ));
}
