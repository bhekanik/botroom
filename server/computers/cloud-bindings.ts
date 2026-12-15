import type { DatabaseSync } from 'node:sqlite';
import type { BrowseAction } from './manager.ts';

export function computerNeeded(db: DatabaseSync, jobId: string): boolean {
  const binding = db
    .prepare('SELECT chatId,rootId,owner FROM cloud_bindings WHERE id=?')
    .get(jobId) as Pick<BindingRow, 'chatId' | 'rootId' | 'owner'> | undefined;
  if (!binding || binding.owner || !db.prepare('SELECT 1 FROM runs WHERE id=?').get(binding.rootId))
    return true;
  if (
    db
      .prepare("SELECT 1 FROM runs WHERE chatId=? AND status='running' AND deadline>?")
      .get(binding.chatId, Date.now())
  )
    return true;
  for (const table of ['action_continuations', 'native_continuations']) {
    if (
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table) &&
      db
        .prepare(
          `SELECT 1 FROM ${table} WHERE chatId=? AND status IN ('pending','submitting','observing')`,
        )
        .get(binding.chatId)
    )
      return true;
  }
  if (
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_items'").get() &&
    db
      .prepare("SELECT 1 FROM work_items WHERE chatId=? AND status IN ('open','waiting')")
      .get(binding.chatId)
  )
    return true;
  return false;
}

export function controllerMatches(binding: { owner: unknown }, owner: boolean): boolean {
  return !!binding.owner === owner;
}

export type BindingRow = {
  id: string;
  requestKey: string;
  chatId: string;
  botId: string;
  rootId: string;
  lease: string | null;
  created: number;
  owner: number;
};
export type CloudPolicy = {
  awaitsPersonOnComputer(jobId: string): boolean;
  decide(
    request: { action: string; resource: string },
    principals: string[],
  ): { decision: string; reason?: string };
};
export type CloudVault = {
  scoped(
    name: string,
    scope: { account: string; botId: string | null },
  ): { fields: string; uses: string };
  fillValue(
    name: string,
    use: {
      account: string;
      botId: string;
      chatId: string;
      jobId: string;
      host: string | null;
      field: string | null;
    },
  ): string;
};
export type ActionInput = { [field: string]: unknown } | null | undefined;
export type SecretFillAction = Extract<BrowseAction, { op: 'secret_fill' }>;
