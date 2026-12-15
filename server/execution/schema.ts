import { WORKSPACE_OWNER } from '../access/index.ts';
import type { Db } from './job-records.ts';
import type { Execution } from './execution.ts';

export function createSchema(ex: Execution, db: Db) {
  db.exec(`
      CREATE TABLE IF NOT EXISTS execution_native_authorities (jobId TEXT PRIMARY KEY, key TEXT NOT NULL, expiresAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS execution_native_leases (jobId TEXT PRIMARY KEY, generation INTEGER NOT NULL, cursor TEXT NOT NULL, revision INTEGER NOT NULL, authorityExpiresAt INTEGER NOT NULL, runtimeLeaseExpiresAt INTEGER NOT NULL, authorityKey TEXT NOT NULL, acknowledged INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS execution_native_cursors (jobId TEXT NOT NULL, cursor TEXT NOT NULL, PRIMARY KEY(jobId,cursor));
      CREATE TABLE IF NOT EXISTS execution_enrollments (hash TEXT PRIMARY KEY, capabilities TEXT NOT NULL, bots TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS execution_workers (id TEXT PRIMARY KEY, name TEXT NOT NULL, tokenHash TEXT NOT NULL,
        capabilities TEXT NOT NULL, bots TEXT NOT NULL, inventory TEXT NOT NULL DEFAULT '{}', seen INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS execution_jobs (id TEXT PRIMARY KEY, requestKey TEXT UNIQUE NOT NULL, botId TEXT NOT NULL,
        chatId TEXT NOT NULL, input TEXT NOT NULL, requirements TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
        workerId TEXT, generation INTEGER NOT NULL DEFAULT 0, deadline INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, result TEXT);
      -- Additive and safe on existing databases. The partial index must repeat the queries' own status list to be used.
      CREATE INDEX IF NOT EXISTS execution_jobs_chat_created ON execution_jobs(chatId, created, id);
      CREATE INDEX IF NOT EXISTS execution_jobs_created ON execution_jobs(created, id);
      CREATE INDEX IF NOT EXISTS execution_jobs_worker_status ON execution_jobs(workerId, status);
      -- The attention scan wants only needs_review and failed jobs; a partial index keeps it off the full job history.
      CREATE INDEX IF NOT EXISTS execution_jobs_review ON execution_jobs(created, id) WHERE status='needs_review';
      CREATE INDEX IF NOT EXISTS execution_jobs_attention ON execution_jobs(chatId) WHERE status IN ('needs_review','failed');
      CREATE INDEX IF NOT EXISTS execution_jobs_active ON execution_jobs(created, id) WHERE status NOT IN ('completed','failed','cancelled','needs_review');
      CREATE TABLE IF NOT EXISTS execution_events (id INTEGER PRIMARY KEY, jobId TEXT NOT NULL, workerSequence INTEGER,
        kind TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(jobId, workerSequence));
      CREATE TABLE IF NOT EXISTS execution_sessions (chatId TEXT NOT NULL, engine TEXT NOT NULL, workspaceId TEXT NOT NULL,
        workerId TEXT NOT NULL, nativeId TEXT NOT NULL, PRIMARY KEY(chatId,engine,workspaceId));
      CREATE TABLE IF NOT EXISTS artifacts (id TEXT PRIMARY KEY,jobId TEXT UNIQUE NOT NULL,name TEXT NOT NULL,bytes INTEGER NOT NULL,hash TEXT NOT NULL,data BLOB NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS artifact_saves (artifactId TEXT PRIMARY KEY, botId TEXT NOT NULL, chatId TEXT NOT NULL, entryId TEXT NOT NULL, account TEXT NOT NULL, key TEXT UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS execution_approvals (id TEXT PRIMARY KEY, jobId TEXT NOT NULL, generation INTEGER NOT NULL,
        workerId TEXT NOT NULL, fingerprint TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL,
        decision TEXT, acknowledged INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL,
        UNIQUE(jobId,generation,id));
      CREATE INDEX IF NOT EXISTS execution_approvals_created ON execution_approvals(created);
      CREATE INDEX IF NOT EXISTS execution_approvals_pending ON execution_approvals(created) WHERE status='pending';
      CREATE TABLE IF NOT EXISTS execution_file_grants (workerId TEXT NOT NULL,botId TEXT NOT NULL,workspaceId TEXT NOT NULL,action TEXT NOT NULL,
        PRIMARY KEY(workerId,botId,workspaceId,action));
      CREATE TABLE IF NOT EXISTS execution_todo_jobs (jobId TEXT PRIMARY KEY,operationId TEXT NOT NULL);
    `);
  if (
    !db
      .prepare('PRAGMA table_info(execution_jobs)')
      .all()
      .some((column) => column.name === 'principals')
  )
    db.exec("ALTER TABLE execution_jobs ADD COLUMN principals TEXT NOT NULL DEFAULT '[]'");
  const columns = db.prepare('PRAGMA table_info(execution_jobs)').all();
  if (!columns.some((c) => c.name === 'received'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN received INTEGER NOT NULL DEFAULT 0');
  if (!columns.some((c) => c.name === 'dispatchedAt'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN dispatchedAt INTEGER NOT NULL DEFAULT 0');
  if (
    !db
      .prepare('PRAGMA table_info(execution_sessions)')
      .all()
      .some((c) => c.name === 'model')
  )
    db.exec('ALTER TABLE execution_sessions ADD COLUMN model TEXT');
  if (!columns.some((c) => c.name === 'mode'))
    db.exec("ALTER TABLE execution_jobs ADD COLUMN mode TEXT NOT NULL DEFAULT ''");
  if (
    !db
      .prepare('PRAGMA table_info(execution_approvals)')
      .all()
      .some((c) => c.name === 'review')
  )
    db.exec('ALTER TABLE execution_approvals ADD COLUMN review TEXT');
  if (
    !db
      .prepare('PRAGMA table_info(execution_approvals)')
      .all()
      .some((c) => c.name === 'released')
  )
    db.exec('ALTER TABLE execution_approvals ADD COLUMN released INTEGER NOT NULL DEFAULT 0');
  if (
    !db
      .prepare('PRAGMA table_info(execution_approvals)')
      .all()
      .some((c) => c.name === 'checkError')
  )
    db.exec('ALTER TABLE execution_approvals ADD COLUMN checkError TEXT');
  db.prepare(
    "UPDATE execution_approvals SET released=CASE WHEN status='approved' THEN 1 ELSE released END,status='pending',decision=NULL,review=NULL,checkError='native_check_required',updated=MAX(updated+1,?) WHERE checkError IS NULL AND (review IS NULL OR json_extract(review,'$.context') IS NULL) AND (status='pending' OR (status='approved' AND acknowledged=0))",
  ).run(ex.now());
  if (!columns.some((c) => c.name === 'requester'))
    db.exec(
      `ALTER TABLE execution_jobs ADD COLUMN requester TEXT NOT NULL DEFAULT '${WORKSPACE_OWNER}'`,
    );
  if (!columns.some((c) => c.name === 'untrusted'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN untrusted INTEGER NOT NULL DEFAULT 0');
  if (!columns.some((c) => c.name === 'labels'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN labels TEXT');
  if (!columns.some((c) => c.name === 'capabilityId'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN capabilityId TEXT');
  if (!columns.some((c) => c.name === 'egress'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN egress TEXT');
  if (!columns.some((c) => c.name === 'unattended'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN unattended INTEGER NOT NULL DEFAULT 0');
  if (!columns.some((c) => c.name === 'workItem'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN workItem TEXT');
  if (!columns.some((c) => c.name === 'reasonCode'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN reasonCode TEXT');
  if (!columns.some((c) => c.name === 'direct'))
    db.exec('ALTER TABLE execution_jobs ADD COLUMN direct INTEGER NOT NULL DEFAULT 0');
}
