import type { DatabaseSync } from 'node:sqlite';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length <= 254 && EMAIL.test(trimmed) ? trimmed : null;
}

export function createOwnerStore(db: DatabaseSync, configuredLogin: string) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS workspace_owner (id INTEGER PRIMARY KEY CHECK(id=1), email TEXT NOT NULL)',
  );
  let email = configuredLogin ? configuredLogin.toLowerCase() : '';
  if (!email) {
    const stored = db.prepare('SELECT email FROM workspace_owner WHERE id=1').get() as
      | { email: string }
      | undefined;
    if (stored?.email) {
      email = stored.email.toLowerCase();
    } else {
      const first = db.prepare('SELECT email FROM user ORDER BY createdAt ASC LIMIT 1').get() as
        | { email: string }
        | undefined;
      if (first?.email) {
        email = first.email.toLowerCase();
        db.prepare('INSERT OR REPLACE INTO workspace_owner VALUES (1,?)').run(email);
      }
    }
  }
  return {
    current: () => email,
    claim(claimed: string) {
      email = claimed.toLowerCase();
      db.prepare('INSERT OR REPLACE INTO workspace_owner VALUES (1,?)').run(email);
    },
    isOwner: (candidate: string | null | undefined) =>
      Boolean(email) && String(candidate ?? '').toLowerCase() === email,
    accountKeyOf(row: { id: string; email: string }): string {
      return this.isOwner(row.email) ? 'owner' : `account:${row.id}`;
    },
  };
}

export type OwnerStore = ReturnType<typeof createOwnerStore>;
