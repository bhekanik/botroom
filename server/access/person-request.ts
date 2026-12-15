import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export const HAND_BACK_MESSAGE =
  'I finished at the computer and handed control back. Check the current page and continue.';
const handBackHash = createHash('sha256').update(HAND_BACK_MESSAGE).digest('hex');

export type AskedIn = { parentId?: string | null };
export type AskingRun = { id: string } | null | undefined;

export function personAskedHere(db: DatabaseSync, chat: AskedIn, run: AskingRun): boolean {
  if (chat.parentId || !run) return false;
  const origin = db.prepare('SELECT source, words FROM run_origins WHERE runId=?').get(run.id) as
    | { source: string; words: string }
    | undefined;
  return origin?.source === 'owner' && origin.words === 'person';
}

export function sentByOwner(db: DatabaseSync, runId: string): boolean {
  return !!db.prepare("SELECT 1 FROM run_origins WHERE runId=? AND source='owner'").get(runId);
}

export function startedByHandBack(db: DatabaseSync, runId: string): boolean {
  return !!db
    .prepare('SELECT 1 FROM run_origins WHERE runId=? AND inputHash=?')
    .get(runId, handBackHash);
}

export type HandBackOrigin = { labelsOf: string | null } & (
  | { source: 'owner'; words: 'person' }
  | { source: 'owner'; words: 'token'; tokenName: string }
  | { source: 'internal' }
);

type StartedBy = { runId: string; source: string; tokenName: string | null; chatId: string };

export function handBackOrigin(
  db: DatabaseSync,
  { jobId, chatId, latestRootId }: { jobId: string; chatId: string; latestRootId: string | null },
): HandBackOrigin | null {
  const opened = db.prepare('SELECT rootId FROM cloud_bindings WHERE id=?').get(jobId) as
    | { rootId: string }
    | undefined;
  const read = db.prepare(
    'SELECT o.runId, o.source, o.tokenName, r.chatId FROM run_origins o JOIN runs r ON r.id=o.runId WHERE o.runId=?',
  );
  const startOf = (rootId: string | null | undefined) =>
    rootId ? (read.get(rootId) as StartedBy | undefined) : undefined;
  const latest = startOf(latestRootId);
  const continued = startOf(opened?.rootId) ?? latest;
  const labelsOf = continued?.runId ?? null;
  if (continued && continued.source !== 'owner')
    return continued.chatId === chatId ? { source: 'internal', labelsOf } : null;
  const tokenName = continued?.tokenName ?? latest?.tokenName;
  return tokenName
    ? { source: 'owner', words: 'token', tokenName, labelsOf }
    : { source: 'owner', words: 'person', labelsOf };
}

export function assertPersonAskedHere(
  db: DatabaseSync,
  chat: AskedIn,
  run: AskingRun,
  refusal: string,
): void {
  if (!personAskedHere(db, chat, run)) throw new Error(`${refusal} Nothing changed.`);
}
