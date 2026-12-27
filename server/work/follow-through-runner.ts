import { Helpers, helperResultMessage } from './bounded-helpers.ts';
import { envelope } from '../trust/index.ts';
import type { RunRow, Store } from '../store/index.ts';
import type { UndeliveredHelperRow } from './bounded-helpers.ts';
import type { FollowThroughRow, FollowThroughs } from './follow-through.ts';

type FollowThroughRunnerDeps = {
  heldRun?: (runId: string) => boolean;
  heldReference?: (reference: string, sourceRunId: string) => boolean;
  store: Store;
  followThroughs: Pick<FollowThroughs, 'pending' | 'close'>;
  helpers: Pick<Helpers, 'undelivered' | 'receipt' | 'deliverable' | 'waitingFor'>;
  stopEpochs: { get(chatId: string): number | undefined };
  submissionStarts: { has(chatId: string): boolean };
  endedSlices: Map<string, string>;
  requesters: { root(rootRunId: string): string | null | undefined };
  record: {
    deskOf(chatId: string): string | null | undefined;
    helperResult(desk: string, run: { id: string }, result: object): unknown;
  };
  recording: (chatId: string, write: () => unknown) => unknown;
  privacy: { canSendIn(account: string, chatId: string): boolean };
  isBusy: (chatId: string) => Promise<boolean>;
  submit: (
    chatId: string,
    content: string,
    requestId: string,
    parent: { rootRunId: string },
    options: { source: string; account: string; workParentRunId?: string },
  ) => Promise<unknown>;
  privateOwner: (chatId: string) => string | null | undefined;
  contextScope: (chatId: string) => string | null | undefined;
  latestOfRequest: (
    chatId: string,
    rootRunId: string,
  ) => { id: string; requestId: string } | null | undefined;
  startNextSlice: (
    chatId: string,
    ended: RunRow,
    stopEpoch: number,
    scope: string,
  ) => Promise<string | null | undefined>;
  readonly closing: boolean;
};

export function createFollowThroughRunner(deps: FollowThroughRunnerDeps) {
  const {
    store,
    followThroughs,
    helpers,
    stopEpochs,
    submissionStarts,
    endedSlices,
    requesters,
    record,
    recording,
    privacy,
    isBusy,
    submit,
    privateOwner,
    contextScope,
    latestOfRequest,
    startNextSlice,
  } = deps;
  let followThroughPass: Promise<void> | null = null;
  const held = (reference: string, source: string) =>
    deps.heldReference?.(reference, source) ?? deps.heldRun?.(source) ?? false;
  function advanceFollowThroughs(): Promise<void> {
    if (followThroughPass) return followThroughPass;
    const pass = (async () => {
      for (const row of followThroughs.pending()) {
        if (deps.closing) return;
        await advanceFollowThrough(row);
      }
    })().finally(() => {
      if (followThroughPass === pass) followThroughPass = null;
    });
    followThroughPass = pass;
    return pass;
  }
  let helperDeliveryPass: Promise<void> | null = null;
  function deliverHelperResults(): Promise<void> {
    if (helperDeliveryPass) return helperDeliveryPass;
    const pass = (async () => {
      for (const row of helpers.undelivered()) {
        if (deps.closing) return;
        await deliverHelperResult(row);
      }
    })()
      .catch((error: Error) => {
        if (!deps.closing)
          store.log(null, 'error', `A helper's result could not be delivered: ${error.message}`);
      })
      .finally(() => {
        if (helperDeliveryPass === pass) helperDeliveryPass = null;
      });
    helperDeliveryPass = pass;
    return pass;
  }
  async function deliverHelperResult(row: UndeliveredHelperRow): Promise<void> {
    const chatId = row.askingChatId,
      requestId = Helpers.deliveryKey(row.id, row.round);
    if (held(requestId, row.parentRunId)) return;
    try {
      store.chat(chatId);
    } catch {
      helpers.receipt(row.id, { chatId, failure: 'desk_deleted' });
      return;
    }
    const epoch = stopEpochs.get(chatId) || 0;
    if (submissionStarts.has(chatId) || (await isBusy(chatId))) return;
    if (
      deps.closing ||
      held(requestId, row.parentRunId) ||
      (stopEpochs.get(chatId) || 0) !== epoch ||
      !helpers.deliverable(row.id) ||
      submissionStarts.has(chatId)
    )
      return;
    const account = requesters.root(row.rootRunId) ?? row.requester;
    const helperRoot = store.latestRun(row.childChatId)?.rootRunId;
    const labels = helperRoot ? store.readLabels(helperRoot) : null;
    if (labels) store.markLabels(row.rootRunId, labels);
    const report = row.resultJson ? JSON.parse(row.resultJson) : null;
    const desk = record.deskOf(chatId);
    if (report && desk)
      recording(chatId, () =>
        record.helperResult(
          desk,
          { id: row.parentRunId },
          {
            requestId: `helper-${row.id}${row.round > 0 ? `-${row.round}` : ''}`,
            task: row.goal,
            ...report,
          },
        ),
      );
    try {
      await submit(
        chatId,
        helperResultMessage(row, (text) => envelope('helper_run', text)),
        requestId,
        { rootRunId: row.rootRunId },
        { source: 'internal', account, workParentRunId: row.parentRunId },
      );
      if (held(requestId, row.parentRunId)) return;
      helpers.receipt(row.id, { chatId, result: 'delivered' });
    } catch (error) {
      if (held(requestId, row.parentRunId)) return;
      if (
        deps.closing ||
        (stopEpochs.get(chatId) || 0) !== epoch ||
        submissionStarts.has(chatId) ||
        (await isBusy(chatId).catch(() => true))
      )
        return;
      store.log(
        chatId,
        'error',
        `A helper's result could not start a turn: ${(error as Error).message}`,
      );
      helpers.receipt(row.id, { chatId, failure: 'refused', error });
    }
  }
  async function advanceFollowThrough(row: FollowThroughRow): Promise<void> {
    const reference = `slice-${row.rootRunId}-after-${row.sourceRunId}`;
    if (held(reference, row.sourceRunId)) return;
    if (row.reason !== 'continue' && row.reason !== 'missing_outcome' && row.reason !== 'nudge')
      return followThroughs.close(row.sourceRunId, 'cancelled');
    const current = () => {
      try {
        return (
          (stopEpochs.get(row.chatId) || 0) === row.stopEpoch &&
          requesters.root(row.rootRunId) === row.account &&
          privateOwner(row.chatId) === row.account &&
          contextScope(row.chatId) === row.scope &&
          privacy.canSendIn(row.account, row.chatId)
        );
      } catch {
        return false;
      }
    };
    if (!current()) return followThroughs.close(row.sourceRunId, 'cancelled');
    const latest = latestOfRequest(row.chatId, row.rootRunId);
    if (latest?.id !== row.sourceRunId)
      return followThroughs.close(
        row.sourceRunId,
        row.reason === 'missing_outcome' &&
          latest?.requestId !== `slice-${row.rootRunId}-after-${row.sourceRunId}`
          ? 'superseded'
          : 'started',
      );
    if (submissionStarts.has(row.chatId) || (await isBusy(row.chatId))) return;
    if (deps.closing || held(reference, row.sourceRunId)) return;
    if (row.reason === 'missing_outcome' && helpers.waitingFor(row.chatId, row.rootRunId)) return;
    const ended = store.db.prepare('SELECT * FROM runs WHERE id=?').get(row.sourceRunId) as
      | RunRow
      | undefined;
    if (!ended) return followThroughs.close(row.sourceRunId, 'cancelled');
    for (const { rootRunId } of store.db
      .prepare('SELECT DISTINCT rootRunId FROM runs WHERE chatId=? AND rootRunId<>? AND created>=?')
      .all(row.chatId, row.rootRunId, ended.created) as Pick<RunRow, 'rootRunId'>[]) {
      const labels = store.readLabels(rootRunId);
      if (labels) store.markLabels(row.rootRunId, labels);
    }
    endedSlices.set(ended.id, row.reason);
    const result = await startNextSlice(row.chatId, ended, row.stopEpoch, row.scope);
    if (result !== 'busy' && !deps.closing && !held(reference, row.sourceRunId))
      followThroughs.close(row.sourceRunId, result ?? 'cancelled');
  }
  const idle = () => followThroughPass;
  return { advanceFollowThroughs, deliverHelperResults, idle };
}
