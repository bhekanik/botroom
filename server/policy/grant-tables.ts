import type { DatabaseSync } from 'node:sqlite';

export function createGrantTables(db: DatabaseSync): void {
  db.exec(`
      CREATE TABLE IF NOT EXISTS capabilities (
        id TEXT PRIMARY KEY, account TEXT NOT NULL, botId TEXT NOT NULL, sink TEXT NOT NULL,
        scope TEXT NOT NULL, dataClass TEXT NOT NULL, createdAt INTEGER NOT NULL, expiresAt INTEGER,
        revokedAt INTEGER, createdBy TEXT NOT NULL, lastUsedAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS capabilities_live ON capabilities(account, botId, sink, revokedAt, expiresAt);
      CREATE TABLE IF NOT EXISTS capability_usage (
        id INTEGER PRIMARY KEY, capabilityId TEXT NOT NULL, jobId TEXT, host TEXT, method TEXT,
        bytes INTEGER, decision TEXT NOT NULL, createdAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS capability_usage_capability ON capability_usage(capabilityId, createdAt);
      CREATE INDEX IF NOT EXISTS capability_usage_job ON capability_usage(jobId);
      CREATE TABLE IF NOT EXISTS egress_audit (
        id INTEGER PRIMARY KEY, createdAt INTEGER NOT NULL, jobId TEXT, workerId TEXT, botId TEXT,
        chatId TEXT, host TEXT, method TEXT, bytes INTEGER, decision TEXT NOT NULL,
        capabilityId TEXT, reason TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS egress_audit_created ON egress_audit(createdAt);
      CREATE INDEX IF NOT EXISTS egress_audit_bot ON egress_audit(botId, createdAt);
      CREATE TABLE IF NOT EXISTS trust_settings (
        id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0
      );
  `);
  const egressColumns = new Set(
    (db.prepare('PRAGMA table_info(egress_audit)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  );
  for (const [name, type] of [
    ['tunnelId', 'TEXT'],
    ['bytesOut', 'INTEGER'],
    ['bytesIn', 'INTEGER'],
  ] as const) {
    if (!egressColumns.has(name)) db.exec(`ALTER TABLE egress_audit ADD COLUMN ${name} ${type}`);
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS egress_audit_tunnel ON egress_audit(tunnelId) WHERE tunnelId IS NOT NULL',
  );
}
