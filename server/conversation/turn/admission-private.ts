import type { RunRow } from '../../store/index.ts';
import type { AdmissionDeps, GroupDelivery, ScheduledTask } from './admission-types.ts';
import type { ParentRun } from './pi-turn.ts';

export function capturePrivateAdmission<S extends ScheduledTask, D extends GroupDelivery>(
  deps: AdmissionDeps<S, D>,
  chatId: string,
  source: string,
  account: string,
  parent: ParentRun | null,
  requestId: string,
  epoch: number,
) {
  const candidate = parent ? deps.followThroughs.original(parent.rootRunId) : null;
  const original = candidate?.chatId === chatId ? candidate : null;
  const owner =
    source === 'owner' &&
    !parent &&
    deps.privateOwner(chatId) === account &&
    deps.privacy.canSendIn(account, chatId);
  const scope = owner ? deps.contextScope(chatId) : null;
  const follow = source === 'internal' && deps.followThroughScopes.get(requestId);
  const assertCurrent = () => {
    if ((deps.stopEpochs.get(chatId) ?? 0) !== epoch)
      throw new Error('Submission cancelled by Stop.');
    if (original) deps.followThroughs.assertCurrent(original);
    if (
      parent &&
      !original &&
      !deps.groups.groupOfChat(chatId) &&
      deps.isTaskRoot(deps.store.chat(chatId), parent.rootRunId)
    )
      throw new Error('The original private admission is unavailable.');
    if (
      scope !== null &&
      (deps.privateOwner(chatId) !== account ||
        deps.contextScope(chatId) !== scope ||
        (deps.stopEpochs.get(chatId) ?? 0) !== epoch ||
        !deps.privacy.canSendIn(account, chatId))
    )
      throw new Error('The private request stopped or its conversation access changed.');
    if (
      follow &&
      (follow.chatId !== chatId ||
        follow.rootRunId !== parent?.rootRunId ||
        deps.requesters.root(follow.rootRunId) !== account ||
        deps.privateOwner(chatId) !== account ||
        deps.contextScope(chatId) !== follow.scope ||
        !deps.privacy.canSendIn(account, chatId))
    )
      throw new Error('The original request stopped or its conversation access changed.');
  };
  return {
    assertCurrent,
    record(run: RunRow) {
      assertCurrent();
      if (original) deps.followThroughs.inherit(run.id);
      else if (scope !== null) {
        const existing = deps.followThroughs.original(run.id);
        if (existing) deps.followThroughs.assertCurrent(existing);
        else
          deps.followThroughs.observe({
            sourceRunId: run.id,
            rootRunId: run.rootRunId,
            chatId,
            account,
            scope,
            stopEpoch: epoch,
          });
      }
    },
  };
}
