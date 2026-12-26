import type { DatabaseSync } from 'node:sqlite';
import type { BrowseAction } from './manager.ts';
import type { ComputerRecord } from './records.ts';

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

export function computerInUse(
  db: DatabaseSync,
  computer: Pick<ComputerRecord, 'lease' | 'control' | 'actionPending' | 'lastActivity'>,
): boolean {
  if (!computer.lease || computer.control) return false;
  const binding = db
    .prepare('SELECT chatId,owner FROM cloud_bindings WHERE id=?')
    .get(computer.lease.jobId) as Pick<BindingRow, 'chatId' | 'owner'> | undefined;
  if (!binding || binding.owner) return false;
  if (computer.actionPending) return true;
  const request = db
    .prepare(
      `SELECT MIN(created) started FROM runs WHERE chatId=? AND rootRunId=(
        SELECT rootRunId FROM runs WHERE chatId=? AND status='running' AND deadline>?
        ORDER BY created DESC,rowid DESC LIMIT 1)`,
    )
    .get(binding.chatId, binding.chatId, Date.now()) as { started: number | null };
  return request.started !== null && (computer.lastActivity ?? 0) >= request.started;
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
