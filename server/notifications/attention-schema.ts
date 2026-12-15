import type { DatabaseSync } from 'node:sqlite';

export function createAttentionEvents(db: DatabaseSync) {
  const events = `CREATE TABLE attention_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chatId TEXT NOT NULL, messageKey TEXT NOT NULL,
      kind TEXT NOT NULL, timestamp INTEGER, UNIQUE(chatId,messageKey))`;
  const existing = (
    db
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='attention_events'")
      .get() as { sql: string } | undefined
  )?.sql;
  if (/AUTOINCREMENT/i.test(existing ?? '')) return;
  db.exec('SAVEPOINT attention_events_ids');
  try {
    if (existing) {
      db.exec(`ALTER TABLE attention_events RENAME TO attention_events_reused_ids; ${events};
          INSERT INTO attention_events(id,chatId,messageKey,kind,timestamp) SELECT id,chatId,messageKey,kind,timestamp FROM attention_events_reused_ids;
          DROP TABLE attention_events_reused_ids;`);
    } else db.exec(events);
    const highest = (
      db
        .prepare(
          'SELECT MAX(COALESCE((SELECT MAX(id) FROM attention_events),0), COALESCE((SELECT MAX(eventId) FROM attention_reads),0)) AS id',
        )
        .get() as { id: number }
    ).id;
    db.prepare("DELETE FROM sqlite_sequence WHERE name='attention_events'").run();
    db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES ('attention_events',?)").run(highest);
    db.exec('DELETE FROM attention_reads WHERE eventId NOT IN (SELECT id FROM attention_events)');
    db.exec('RELEASE attention_events_ids');
  } catch (error) {
    db.exec('ROLLBACK TO attention_events_ids; RELEASE attention_events_ids');
    throw error;
  }
}
