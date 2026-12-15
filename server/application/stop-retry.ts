import type { DatabaseSync } from 'node:sqlite';
import { ApplicationReceipts } from './receipts.ts';
import { stopPayloadHash, type RunStopDependencies } from './run-stop.ts';

export type StopRetry = { runId: string; operationId: string; expectedRevision?: number };
export type StopRetries = (
  account: string,
) => (chatId: string, runId: string | null | undefined, revision?: number) => StopRetry | null;

export function createStopRetries(
  db: DatabaseSync,
  superseded?: RunStopDependencies['stopWorkSuperseded'],
  isInFlight?: (account: string, operationId: string, runId?: string) => boolean,
): StopRetries {
  const receipts = new ApplicationReceipts(db);
  return (account) => {
    const unfinished = receipts.resumableTargets(account, 'run.stop');
    return (chatId, runId, revision) => {
      if (!runId) return null;
      const receipt = unfinished.get(runId);
      if (
        !receipt ||
        isInFlight?.(account, receipt.operationId, runId) ||
        superseded?.(chatId, runId, receipt.created)
      )
        return null;
      const { operationId, payloadHash } = receipt;
      if (payloadHash === stopPayloadHash(account, runId)) return { runId, operationId };
      return revision !== undefined && payloadHash === stopPayloadHash(account, runId, revision)
        ? { runId, operationId, expectedRevision: revision }
        : null;
    };
  };
}
