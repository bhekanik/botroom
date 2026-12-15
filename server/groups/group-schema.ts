import type { DatabaseSync } from 'node:sqlite';
import { GROUP_QUEUE_TRANSITIONS } from './group-records.ts';

export const GROUP_AUDIENCE = 'group:';

const inList = (list: readonly unknown[]) => list.map(() => '?').join(',');

export function initializeGroupSchema(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, persistent INTEGER NOT NULL, created INTEGER NOT NULL,
        lastActivity INTEGER NOT NULL, botReplyAt INTEGER, resolvedAt INTEGER, closeAttempts INTEGER NOT NULL DEFAULT 0, closeError TEXT, closingSince INTEGER, archivedAt INTEGER, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS group_members (groupId TEXT NOT NULL, member TEXT NOT NULL, kind TEXT NOT NULL, addedBy TEXT NOT NULL, added INTEGER NOT NULL, PRIMARY KEY(groupId, member));
      CREATE TABLE IF NOT EXISTS group_messages (id INTEGER PRIMARY KEY, groupId TEXT NOT NULL, author TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, addressed TEXT NOT NULL,
        requestId TEXT, created INTEGER NOT NULL, UNIQUE(groupId, requestId));
      CREATE TABLE IF NOT EXISTS group_cursors (groupId TEXT NOT NULL, botId TEXT NOT NULL, throughAt INTEGER NOT NULL, PRIMARY KEY(groupId, botId));
      CREATE TABLE IF NOT EXISTS group_queue (id INTEGER PRIMARY KEY, groupId TEXT NOT NULL, botId TEXT NOT NULL, messageId INTEGER NOT NULL, account TEXT NOT NULL, status TEXT NOT NULL,
        created INTEGER NOT NULL, error TEXT, UNIQUE(messageId, botId));
      CREATE TABLE IF NOT EXISTS group_actions (actionId TEXT PRIMARY KEY, groupId TEXT, fingerprint TEXT NOT NULL, result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS group_message_inputs (messageId INTEGER PRIMARY KEY, addressedJson TEXT NOT NULL, replyTargetJson TEXT, quoteJson TEXT);
      CREATE TABLE IF NOT EXISTS group_run_inputs (runId TEXT PRIMARY KEY, queueId INTEGER NOT NULL, ownerText TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS group_windows (queueId INTEGER PRIMARY KEY, groupId TEXT NOT NULL, botId TEXT NOT NULL, total INTEGER NOT NULL, shownJson TEXT NOT NULL,
        leftOutJson TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS group_window_notes (runId TEXT NOT NULL, noteId TEXT NOT NULL, title TEXT NOT NULL, PRIMARY KEY(runId, noteId));
      CREATE TABLE IF NOT EXISTS group_reads (groupId TEXT NOT NULL, account TEXT NOT NULL, throughId INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(groupId, account));
      CREATE TABLE IF NOT EXISTS group_escalations (id INTEGER PRIMARY KEY, groupId TEXT NOT NULL, chatId TEXT NOT NULL, botId TEXT NOT NULL, replyId TEXT NOT NULL,
        account TEXT NOT NULL, created INTEGER NOT NULL, status TEXT NOT NULL, clearedAt INTEGER, clearedBy TEXT, UNIQUE(replyId, account));
      CREATE INDEX IF NOT EXISTS group_escalations_open ON group_escalations(status, groupId);
      CREATE UNIQUE INDEX IF NOT EXISTS threads_group_audience
        ON threads(botId, audience) WHERE kind='group' AND audience IS NOT NULL;`);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='group_bot_chats'").get())
    db.exec(`INSERT OR IGNORE INTO threads(chatId, botId, kind, audience, createdAt)
        SELECT b.chatId, b.botId, 'group', '${GROUP_AUDIENCE}' || b.groupId, COALESCE(CAST(strftime('%s', c.created) AS INTEGER) * 1000, 0)
        FROM group_bot_chats b JOIN chats c ON c.id=b.chatId;
      DROP TABLE group_bot_chats;`);
  const { from, to } = GROUP_QUEUE_TRANSITIONS.restart;
  db.prepare(`UPDATE group_queue SET status=? WHERE status IN (${inList(from)})`).run(to, ...from);
}
