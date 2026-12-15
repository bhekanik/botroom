import type { DatabaseSync } from 'node:sqlite';

export class BotNotifications {
  declare db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS push_muted_bots (
      account TEXT NOT NULL, botId TEXT NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY(account,botId));
      CREATE TRIGGER IF NOT EXISTS push_muted_bots_delete AFTER DELETE ON bots
      BEGIN DELETE FROM push_muted_bots WHERE botId=OLD.id; END;`);
  }
  muted(account: string, botId: string) {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM push_muted_bots WHERE account=? AND botId=?')
        .get(account, botId),
    );
  }
  update(account: string, botId: string, muted: boolean) {
    if (muted)
      this.db
        .prepare('INSERT OR IGNORE INTO push_muted_bots VALUES (?,?,?)')
        .run(account, botId, Date.now());
    else
      this.db
        .prepare('DELETE FROM push_muted_bots WHERE account=? AND botId=?')
        .run(account, botId);
    return { botId, muted };
  }
}
