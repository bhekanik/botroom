import type { DatabaseSync } from 'node:sqlite';

type Legacy = { type: 'inbox_watch'; accountId: string; email: string; everyMinutes: number };

const hasTable = (db: DatabaseSync, name: string): boolean =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

function arrival(spec: Legacy) {
  return {
    type: 'arrival_watch',
    source: { tool: 'mail_search', args: { accountId: spec.accountId } },
    label: spec.email,
    everyMinutes: spec.everyMinutes,
  };
}

function convert(json: string): string | null {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return parsed?.type === 'inbox_watch' ? JSON.stringify(arrival(parsed as Legacy)) : null;
}

export function migrateInboxWatches(db: DatabaseSync): number {
  let moved = 0;
  const rewrite = (table: string, key: string, column: string, nested: boolean) => {
    if (!hasTable(db, table)) return;
    const rows = db.prepare(`SELECT ${key} AS id, ${column} AS value FROM ${table}`).all() as {
      id: string;
      value: string;
    }[];
    for (const row of rows) {
      let next: string | null = null;
      if (nested) {
        try {
          const outer = JSON.parse(row.value);
          const inner = typeof outer.spec === 'string' ? convert(outer.spec) : null;
          if (inner) next = JSON.stringify({ ...outer, spec: inner });
        } catch {
          next = null;
        }
      } else next = convert(row.value);
      if (!next) continue;
      db.prepare(`UPDATE ${table} SET ${column}=? WHERE ${key}=?`).run(next, row.id);
      moved++;
    }
  };
  rewrite('schedules', 'id', 'spec', false);
  rewrite('schedule_proposals', 'id', 'spec', false);
  rewrite('schedule_trash', 'id', 'row', true);
  db.exec('DROP TABLE IF EXISTS mail_watch_checkpoints; DROP TABLE IF EXISTS mail_watch_health;');
  return moved;
}
