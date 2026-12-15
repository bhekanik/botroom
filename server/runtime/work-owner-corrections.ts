import { createHash } from 'node:crypto';
import { doneWhenOf, requestedArtifact, restoredArtifactOf } from '../conversation/index.ts';
import type { Privacy } from '../access/index.ts';
import type { Requesters } from '../conversation/index.ts';
import type { Store, RunRow } from '../store/index.ts';
import type { DoneWhen, WorkItems } from '../work/index.ts';

type Deps = {
  store: Store;
  workItems: WorkItems;
  doneWhen: DoneWhen;
  requesters: Requesters;
  privacy: Privacy;
  policy: { revision: number };
  stopEpochs: { get(chatId: string): number | undefined };
  contextScope(chatId: string): string;
};
type Correction = {
  workItemId: string;
  rootRunId: string;
  runId: string;
  receiptToken: string;
  scope: string;
  policyRevision: number;
  originalDoneWhen: string;
  doneWhen: string;
};
export function createWorkOwnerCorrections(deps: Deps) {
  const { store, workItems, doneWhen, requesters, privacy, policy, contextScope, stopEpochs } =
    deps;
  const person = (root: string, account: string) =>
    requesters.recorded(root) === account &&
    !!store.db
      .prepare("SELECT 1 FROM run_origins WHERE runId=? AND source='owner' AND words='person'")
      .get(root);
  const receipt = (run: RunRow, token: string, account: string, scope: string) =>
    store.db
      .prepare(
        "SELECT i.inputHash FROM input_receipts i JOIN run_origins o ON o.runId=i.runId WHERE i.runId=? AND i.chatId=? AND i.token=? AND o.source='owner' AND o.words='person'",
      )
      .get(run.id, run.chatId, token) ??
    store.db
      .prepare(
        'SELECT inputHash FROM steering_receipts WHERE runId=? AND chatId=? AND rootRunId=? AND token=? AND account=? AND scope=?',
      )
      .get(run.id, run.chatId, run.rootRunId, token, account, scope);
  const source = (id: string, chatId: string, account: string) => {
    const { item, original } = workItems.completion(chatId, account, id);
    if (!original?.lastRunId || original.chatId !== chatId || item.chatId !== chatId) return null;
    const origin = workItems.executions.origin(id);
    if (
      !origin ||
      origin.chatId !== chatId ||
      origin.account !== account ||
      origin.botId !== item.botId ||
      origin.scope !== contextScope(chatId) ||
      origin.stopEpoch !== (stopEpochs.get(chatId) ?? 0)
    )
      return null;
    const run = store.db
      .prepare('SELECT r.* FROM runs r JOIN runs o ON o.rootRunId=r.id WHERE o.id=?')
      .get(original.lastRunId) as RunRow | undefined;
    if (
      !run ||
      run.id !== origin.rootRunId ||
      run.chatId !== chatId ||
      !person(run.id, account) ||
      run.status === 'cancelled'
    )
      return null;
    if (!store.db.prepare('SELECT 1 FROM input_receipts WHERE runId=?').get(run.id)) return null;
    const requirement = doneWhen.get(run.id);
    const form = requestedArtifact(requirement);
    const originalForm =
      requestedArtifact(original.doneWhen) ?? requestedArtifact(doneWhenOf(original.doneWhen));
    const kind = (value: string | null) => (value === 'spreadsheet' ? 'sheet' : value);
    if (!form || kind(form) !== kind(originalForm)) return null;
    return { item, run, requirement };
  };
  return {
    apply(run: RunRow, content: string, token: string, account: string) {
      if (
        requesters.recorded(run.rootRunId) !== account ||
        !privacy.ownsBot(account, store.chat(run.chatId).botId)
      )
        return;
      const accepted = receipt(run, token, account, contextScope(run.chatId));
      if (!accepted || accepted.inputHash !== createHash('sha256').update(content).digest('hex'))
        return;
      const items = workItems
        .forChat(run.chatId, account)
        .filter((item) => item.chatId === run.chatId);
      if (items.length !== 1) return;
      const candidate = source(items[0]!.id, run.chatId, account);
      if (!candidate || candidate.run.id === run.rootRunId) return;
      const restored = store.db
        .prepare('SELECT 1 FROM work_owner_corrections WHERE workItemId=?')
        .get(candidate.item.id)
        ? restoredArtifactOf(content, candidate.requirement)
        : null;
      const narrowed = doneWhenOf(content, candidate.requirement);
      if (requestedArtifact(narrowed) && !restored) return;
      const criterion = restored ?? narrowed ?? 'No artifact required.';
      const scope = contextScope(run.chatId);
      store.db.exec('SAVEPOINT work_owner_correction');
      try {
        workItems.update(
          run.chatId,
          account,
          {
            id: candidate.item.id,
            expectedRevision: candidate.item.revision,
            doneWhen: criterion,
          },
          {
            runId: run.id,
            chatId: run.chatId,
            account,
            stopEpoch: stopEpochs.get(run.chatId) ?? 0,
          },
        );
        if (restored)
          store.db
            .prepare('DELETE FROM work_owner_corrections WHERE workItemId=?')
            .run(candidate.item.id);
        else
          store.db
            .prepare(`INSERT INTO work_owner_corrections(workItemId,rootRunId,runId,receiptToken,scope,policyRevision,originalDoneWhen,doneWhen)
          VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(workItemId) DO UPDATE SET runId=excluded.runId,receiptToken=excluded.receiptToken,scope=excluded.scope,policyRevision=excluded.policyRevision,originalDoneWhen=excluded.originalDoneWhen,doneWhen=excluded.doneWhen`)
            .run(
              candidate.item.id,
              candidate.run.id,
              run.id,
              token,
              scope,
              policy.revision,
              candidate.requirement,
              criterion,
            );
        store.db.exec('RELEASE work_owner_correction');
      } catch (error) {
        store.db.exec('ROLLBACK TO work_owner_correction');
        store.db.exec('RELEASE work_owner_correction');
        throw error;
      }
    },
    get(id: string, chatId: string, account: string): string | undefined {
      const correction = store.db
        .prepare('SELECT * FROM work_owner_corrections WHERE workItemId=?')
        .get(id) as Correction | undefined;
      if (!correction) return undefined;
      const original = source(id, chatId, account);
      const run = store.db.prepare('SELECT * FROM runs WHERE id=?').get(correction.runId) as
        | RunRow
        | undefined;
      if (
        !original ||
        original.run.id !== correction.rootRunId ||
        original.requirement !== correction.originalDoneWhen ||
        !run ||
        run.chatId !== chatId ||
        requesters.recorded(run.rootRunId) !== account ||
        run.status === 'cancelled' ||
        !receipt(run, correction.receiptToken, account, correction.scope) ||
        contextScope(chatId) !== correction.scope ||
        !privacy.ownsBot(account, store.chat(chatId).botId)
      )
        throw new Error('The owner correction is no longer current. Nothing was marked done.');
      return correction.doneWhen;
    },
  };
}
