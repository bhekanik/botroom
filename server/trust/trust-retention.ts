import type { DatabaseSync } from 'node:sqlite';

const TRUST_RETENTION_DAYS = 90;
export const SWEEP_MS = 3_600_000;
const DAY = 86_400_000;
type RetentionTable = 'capability_usage' | 'egress_audit' | 'vault_audit' | 'computer_action_log';
export type TrustRetentionResult = Record<RetentionTable, number> & { more: boolean };
interface TrustRetentionOptions {
  now?: number;
  batch?: number;
  maxBatches?: number;
  log?: ((line: string) => void) | null;
}

const TABLES: readonly (readonly [RetentionTable, string, string])[] = [
  ['capability_usage', 'createdAt', 'capability_usage_created'],
  ['egress_audit', 'createdAt', 'egress_audit_created'],
  ['vault_audit', 'created', 'vault_audit_created'],
  ['computer_action_log', 'createdAt', 'computer_action_log_created'],
];

export function sweepTrustRetention(
  db: DatabaseSync,
  { now = Date.now(), batch = 500, maxBatches = 20, log = null }: TrustRetentionOptions = {},
): TrustRetentionResult {
  const result: TrustRetentionResult = {
    capability_usage: 0,
    egress_audit: 0,
    vault_audit: 0,
    computer_action_log: 0,
    more: false,
  };
  if (!Number.isSafeInteger(now) || now <= 0) return result;
  const cutoff = now - TRUST_RETENTION_DAYS * DAY;
  for (const [table, column, index] of TABLES) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
      continue;
    db.exec(`CREATE INDEX IF NOT EXISTS ${index} ON ${table}(${column})`);
    const remove = db.prepare(
      `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE ${column}<? ORDER BY ${column} LIMIT ?)`,
    );
    let full = 0;
    while (full < maxBatches) {
      const gone = Number(remove.run(cutoff, batch).changes);
      result[table] += gone;
      if (gone < batch) break;
      full++;
    }
    if (
      full === maxBatches &&
      db.prepare(`SELECT 1 FROM ${table} WHERE ${column}<? LIMIT 1`).get(cutoff)
    )
      result.more = true;
  }
  if (log && TABLES.some(([table]) => result[table])) {
    log(
      `Trust retention: removed records older than ${TRUST_RETENTION_DAYS} days: ${TABLES.map(([table]) => `${table} ${result[table]}`).join(', ')}${result.more ? '; more are due and go on the next run' : ''}.`,
    );
  }
  return result;
}
