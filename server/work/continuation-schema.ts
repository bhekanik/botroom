import type { Store } from '../store/index.ts';

export function recoverContinuationSchema(store: Store, revive: (id: string) => void): void {
  store.db.exec(`CREATE TABLE IF NOT EXISTS native_continuations (
      jobId TEXT PRIMARY KEY, chatId TEXT NOT NULL, rootRunId TEXT NOT NULL,
      status TEXT NOT NULL, content TEXT, deadline INTEGER
    )`);
  store.db
    .exec(`CREATE TABLE IF NOT EXISTS action_continuations (id TEXT PRIMARY KEY,kind TEXT NOT NULL,referenceId TEXT NOT NULL,
      chatId TEXT NOT NULL,rootRunId TEXT NOT NULL,deadline INTEGER NOT NULL,status TEXT NOT NULL,content TEXT)`);
  store.db
    .exec(`CREATE INDEX IF NOT EXISTS action_continuations_open ON action_continuations(status) WHERE status IN ('pending','submitting');
      CREATE INDEX IF NOT EXISTS action_continuations_reference ON action_continuations(kind, referenceId);
      CREATE INDEX IF NOT EXISTS action_continuations_chat_content ON action_continuations(chatId) WHERE content IS NOT NULL;
      CREATE INDEX IF NOT EXISTS native_continuations_open ON native_continuations(status) WHERE status IN ('pending','submitting');
      CREATE INDEX IF NOT EXISTS native_continuations_chat_content ON native_continuations(chatId) WHERE content IS NOT NULL`);
  for (const [kind, table, answered] of [
    ['intent', 'intent_questions', 'answered'],
    ['credential', 'credential_requests', 'saved'],
  ] as const) {
    if (!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
      continue;
    for (const { id } of store.db
      .prepare(`SELECT id FROM action_continuations WHERE kind=? AND status='expired'
        AND EXISTS (SELECT 1 FROM ${table} r JOIN runs origin ON origin.id=r.rootRunId
          WHERE r.id=action_continuations.referenceId AND r.chatId=action_continuations.chatId
          AND r.rootRunId=action_continuations.rootRunId AND r.status IN ('pending',?) AND origin.status<>'cancelled')`)
      .all(kind, answered) as { id: string }[])
      revive(id);
  }
  if (
    !store.db
      .prepare('PRAGMA table_info(native_continuations)')
      .all()
      .some((column) => column.name === 'toldIn')
  )
    store.db.exec('ALTER TABLE native_continuations ADD COLUMN toldIn TEXT');
}
