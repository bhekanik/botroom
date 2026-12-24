import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export type PiOwnerRepairResult = {
  conversations: number;
  tasks: number;
};

type IdRecordRow = { id: number | string; record: string };

function hasTable(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  );
}

export function repairDanglingPiOwners(piDbPath: string): PiOwnerRepairResult {
  if (!existsSync(piDbPath)) return { conversations: 0, tasks: 0 };
  const db = new DatabaseSync(piDbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (!hasTable(db, 'conversations') || !hasTable(db, 'tasks')) {
      return { conversations: 0, tasks: 0 };
    }
    let conversations = 0;
    let tasks = 0;
    const hasTask = db.prepare('SELECT 1 FROM tasks WHERE id = ?');
    const updateConv = db.prepare(
      'UPDATE conversations SET owner_conversation_id = NULL, owner_task_id = NULL, record = ? WHERE id = ?',
    );
    const updateTask = db.prepare('UPDATE tasks SET record = ? WHERE id = ?');
    db.exec('BEGIN IMMEDIATE');
    try {
      const convRows = db
        .prepare(
          "SELECT id, record FROM conversations WHERE owner_conversation_id IS NOT NULL OR owner_task_id IS NOT NULL OR json_extract(record, '$.owner.taskId') IS NOT NULL",
        )
        .all() as IdRecordRow[];
      for (const row of convRows) {
        const parsed = JSON.parse(row.record) as Record<string, unknown>;
        const owner = parsed.owner as { taskId?: number | string } | undefined;
        const taskId = owner?.taskId;
        if (taskId === undefined || taskId === null || !hasTask.get(taskId)) {
          delete parsed.owner;
          updateConv.run(JSON.stringify(parsed), row.id);
          conversations++;
        }
      }
      const taskRows = db
        .prepare(
          `SELECT id, record FROM tasks WHERE record LIKE '%"owner"%' AND json_extract(record, '$.owner') IS NOT NULL`,
        )
        .all() as IdRecordRow[];
      for (const row of taskRows) {
        const parsed = JSON.parse(row.record) as Record<string, unknown>;
        const ownerTaskId = parsed.owner;
        if (
          (typeof ownerTaskId === 'number' || typeof ownerTaskId === 'string') &&
          !hasTask.get(ownerTaskId)
        ) {
          delete parsed.owner;
          updateTask.run(JSON.stringify(parsed), row.id);
          tasks++;
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { conversations, tasks };
  } finally {
    db.close();
  }
}
