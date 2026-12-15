import type { DatabaseSync } from 'node:sqlite';

export function createPageSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS pages (id TEXT PRIMARY KEY, botId TEXT NOT NULL, account TEXT NOT NULL, chatId TEXT NOT NULL, title TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'owner', currentVersion INTEGER NOT NULL, keep INTEGER NOT NULL DEFAULT 0, expiresAt INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL,
    removed INTEGER, removedReason TEXT, fromCall TEXT);
    CREATE INDEX IF NOT EXISTS pages_by_owner ON pages(account, botId, updated);
    CREATE TABLE IF NOT EXISTS page_versions (pageId TEXT NOT NULL, version INTEGER NOT NULL, entryId TEXT, runId TEXT, marked INTEGER NOT NULL, scriptsOnBy TEXT, scriptsOnAt INTEGER,
      files TEXT NOT NULL, bytes INTEGER NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(pageId, version));
    CREATE TABLE IF NOT EXISTS page_grants (tokenHash TEXT PRIMARY KEY, pageId TEXT NOT NULL, version INTEGER, account TEXT, kind TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS page_grants_by_page ON page_grants(pageId);
    CREATE INDEX IF NOT EXISTS page_grants_by_expiry ON page_grants(expires);
    CREATE TABLE IF NOT EXISTS page_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, account TEXT NOT NULL, botId TEXT NOT NULL, pageId TEXT NOT NULL,
      version INTEGER, event TEXT NOT NULL, detail TEXT, actor TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS page_audit_by_account ON page_audit(account, at);
    CREATE TABLE IF NOT EXISTS page_settings (account TEXT PRIMARY KEY, expiryDays INTEGER NOT NULL);`);
  if (
    !db
      .prepare('PRAGMA table_info(pages)')
      .all()
      .some((column) => column.name === 'fromCall')
  )
    db.exec('ALTER TABLE pages ADD COLUMN fromCall TEXT');
}
