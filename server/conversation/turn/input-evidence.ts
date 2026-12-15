import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { publicEntry } from '../record/public-entries.ts';
import type { PublicEntryValue } from '../../../contracts/index.ts';
import type { RunRow, Store } from '../../store/index.ts';
import type { AcceptedInput } from '../attachment-rows.ts';
import type { PiEntry } from '../record/pi-entry.ts';
import type { PiStorage } from './pi-turn.ts';

export type InputEvidenceDeps = {
  store: Pick<Store, 'db' | 'chat'>;
  requesters: { root(rootRunId: string): string };
  contextScope: (chatId: string) => unknown;
  attachments: {
    acceptedInput(chatId: string, requestId: string): AcceptedInput | null;
    matchesInput(
      receipt: AcceptedInput | null | undefined,
      entry: PiEntry | null | undefined,
    ): boolean;
  };
  piStorage: PiStorage;
};

export function createInputEvidence(deps: InputEvidenceDeps) {
  const { store, requesters, contextScope, attachments, piStorage } = deps;
  async function inputEvidence(
    runId: string,
    inputRequestId: string,
    assertReadCurrent: () => unknown,
  ) {
    if (typeof assertReadCurrent !== 'function')
      throw new Error('Input evidence requires a trusted read guard.');
    const assertRead = () => {
      if (assertReadCurrent() !== undefined)
        throw new Error('Input read guard must be synchronous and return nothing.');
    };
    assertRead();
    const original = store.db.prepare('SELECT * FROM runs WHERE id=?').get(runId) as
      | RunRow
      | undefined;
    if (!original) return { run: null, inputRequestId, submission: null };
    const chat = store.chat(original.chatId),
      requester = requesters.root(original.rootRunId),
      audience = contextScope(original.chatId);
    const check = () => {
      assertRead();
      const current = store.db.prepare('SELECT * FROM runs WHERE id=?').get(runId) as
          | RunRow
          | undefined,
        scope = store.chat(original.chatId);
      if (
        !current ||
        current.chatId !== original.chatId ||
        current.requestId !== original.requestId ||
        current.rootRunId !== original.rootRunId ||
        current.deadline !== original.deadline ||
        requesters.root(current.rootRunId) !== requester ||
        scope.botId !== chat.botId ||
        scope.parentId !== chat.parentId ||
        contextScope(original.chatId) !== audience
      )
        throw new Error('Original input scope changed.');
      return { ...current, requester };
    };
    const receipt = attachments.acceptedInput(original.chatId, inputRequestId);
    const unavailable = () => ({ run: check(), inputRequestId, submission: null });
    if (
      !receipt ||
      receipt.runId !== runId ||
      (receipt.kind === 'botroom.steer' &&
        (receipt.account !== requester ||
          receipt.rootRunId !== original.rootRunId ||
          receipt.deadline !== original.deadline))
    )
      return unavailable();
    const submission = await piStorage.submissionByRequest(
      original.chatId,
      receipt.piRequestId,
      ctx,
    );
    check();
    if (!submission) return unavailable();
    if (
      submission.type !== 'input' ||
      submission.requestId !== receipt.piRequestId ||
      (
        store.db.prepare('SELECT id FROM chats WHERE id=?').get(submission.conversationId) as
          | { id: string }
          | undefined
      )?.id !== original.chatId
    )
      return unavailable();
    if (submission.entry === undefined) return unavailable();
    const input = await piStorage.entry(original.chatId, submission.entry, ctx);
    check();
    if (!attachments.matchesInput(receipt, input?.entry)) return unavailable();
    let output: PublicEntryValue | undefined;
    if (submission.answer !== undefined) {
      const answer = await piStorage.entry(original.chatId, submission.answer, ctx);
      check();
      if (answer) output = publicEntry(answer.entry);
    }
    return {
      run: check(),
      inputRequestId,
      submission: {
        id: submission.id,
        status: submission.status,
        ...(submission.answer === undefined ? {} : { answer: submission.answer }),
      },
      ...(output ? { output } : {}),
    };
  }
  return { inputEvidence };
}
