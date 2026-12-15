import type { AdmissionInput } from './admission-options.ts';
import type { Submit } from '../../conversation/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { Late } from './late.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { z } from 'zod';

const StoredRoot = z.object({ rootRunId: z.string().min(1) });
const ModelReceipt = z.object({ provider: z.string().min(1), model: z.string().min(1) });

type Options = { account: string; actionId: string; model: null; scope: 'once' };
type Dependencies = {
  submit: Submit;
  savedInput(chatId: string, run: RunRow): Promise<string | null>;
};

export function createDoctorRetry(before: AdmissionInput, late: Late, deps: Dependencies) {
  const { store, followThroughs, followThroughScopes, requesters, piStorage } = before;
  const refused = () =>
    Object.assign(new Error('The original request cannot be recovered safely.'), {
      handoffRefusal: 'not_allowed',
    });
  return async (chatId: string, options: Options) => {
    if (!/^doctor-[\w-]{1,100}-[1-9]$/.test(options.actionId)) throw refused();
    const requestId = `retry-${options.actionId}`;
    const existingRow = store.db
      .prepare('SELECT * FROM runs WHERE chatId=? AND requestId=?')
      .get(chatId, requestId);
    if (existingRow) {
      const existing = StoredRoot.safeParse(existingRow);
      if (!existing.success || requesters.root(existing.data.rootRunId) !== options.account)
        throw refused();
      const accepted = await piStorage.submissionByRequest(chatId, requestId, ctx);
      if (accepted) return { replayed: true };
      throw refused();
    }
    const failed = store.latestRun(chatId);
    if (!failed || failed.status !== 'failed') throw refused();
    const original = followThroughs.original(failed.id);
    if (!original || original.account !== options.account || original.chatId !== chatId)
      throw refused();
    const assertCurrent = () => {
      try {
        followThroughs.assertCurrent(original);
        if (
          !late.doctor.enabled() ||
          store.latestRun(chatId)?.id !== failed.id ||
          late.doctor.toolsRan(failed) ||
          failed.deadline <= Date.now()
        )
          throw refused();
      } catch {
        throw refused();
      }
    };
    assertCurrent();
    const content = await deps.savedInput(chatId, failed);
    assertCurrent();
    if (content === null) throw refused();
    const model = ModelReceipt.safeParse(
      store.db
        .prepare('SELECT provider,model FROM input_receipts WHERE runId=?')
        .get(original.rootRunId),
    );
    if (!model.success) throw refused();
    followThroughScopes.set(requestId, {
      chatId,
      rootRunId: original.rootRunId,
      afterRunId: failed.id,
      scope: original.scope,
    });
    try {
      const accepted = await deps.submit(
        chatId,
        content,
        requestId,
        { rootRunId: original.rootRunId, deadline: failed.deadline },
        {
          source: 'internal',
          account: original.account,
          model: model.data,
          retryOf: failed.id,
          retryFrom: ['failed'],
          labelsOf: original.rootRunId,
          workParentRunId: failed.id,
        },
      );
      return { id: accepted.id };
    } catch (error) {
      try {
        followThroughs.assertCurrent(original);
      } catch {
        throw refused();
      }
      throw error;
    } finally {
      followThroughScopes.delete(requestId);
    }
  };
}
