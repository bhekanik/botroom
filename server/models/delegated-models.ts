import type { DatabaseSync } from 'node:sqlite';
import type { ModelRef } from './model-ref.ts';

type DelegatedRequest = { rootRunId: string; senderBotId: string };
export type DelegatedModel = ModelRef & DelegatedRequest;

export class DelegatedModels {
  declare db: DatabaseSync;
  declare now: () => number;

  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    db.exec(
      'CREATE TABLE IF NOT EXISTS delegated_models (chatId TEXT PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL, rootRunId TEXT NOT NULL, senderBotId TEXT NOT NULL, created INTEGER NOT NULL)',
    );
  }
  set(
    chatId: string,
    { provider, model }: ModelRef,
    { rootRunId, senderBotId }: DelegatedRequest,
  ): DelegatedModel | null {
    this.db
      .prepare('INSERT OR REPLACE INTO delegated_models VALUES (?,?,?,?,?,?)')
      .run(chatId, provider, model, rootRunId, senderBotId, this.now());
    return this.get(chatId);
  }
  clear(chatId: string): void {
    this.db.prepare('DELETE FROM delegated_models WHERE chatId=?').run(chatId);
  }
  all(): Map<string, DelegatedModel> {
    const rows = this.db
      .prepare('SELECT chatId, provider, model, rootRunId, senderBotId FROM delegated_models')
      .all() as (DelegatedModel & { chatId: string })[];
    return new Map(rows.map(({ chatId, ...row }): [string, DelegatedModel] => [chatId, row]));
  }
  get(chatId: string): DelegatedModel | null {
    return (
      (this.db
        .prepare(
          'SELECT provider, model, rootRunId, senderBotId FROM delegated_models WHERE chatId=?',
        )
        .get(chatId) as DelegatedModel | undefined) ?? null
    );
  }
  forRun(chatId: string, rootRunId: unknown): ModelRef | null {
    const row = this.get(chatId);
    return row && typeof rootRunId === 'string' && row.rootRunId === rootRunId
      ? { provider: row.provider, model: row.model }
      : null;
  }
}
