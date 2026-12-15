import type { DatabaseSync } from 'node:sqlite';

export class StarterBotState {
  declare db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS starter_bot_seeded (
      account TEXT PRIMARY KEY,
      seededAt INTEGER NOT NULL
    )`);
  }

  isSeeded(account: string): boolean {
    return (
      this.db.prepare('SELECT 1 FROM starter_bot_seeded WHERE account=?').get(account) !== undefined
    );
  }

  markSeeded(account: string, at: number = Date.now()): void {
    this.db
      .prepare('INSERT OR IGNORE INTO starter_bot_seeded(account, seededAt) VALUES (?, ?)')
      .run(account, at);
  }
}
