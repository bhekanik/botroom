import type { Job } from '../../execution/index.ts';
import type { Mandates } from '../../work/index.ts';

type Owners = {
  mandates: Mandates;
  bindingOf: (jobId: string) => { workItemId: string; generation: number } | undefined;
  originOf: (workItemId: string) => { rootRunId: string; scope: string; stopEpoch: number } | null;
  scopeOf: (chatId: string, account: string) => { botId: string; account: string } | null;
  contextScope: (chatId: string) => string;
  stopEpoch: (chatId: string) => number;
  current: (jobId: string) => boolean;
  now: () => number;
};

export function nativeGoalAuthority(owners: Owners, job: Job) {
  const binding = owners.bindingOf(job.id);
  const mandate = binding && owners.mandates.live(binding.workItemId);
  const origin = binding && owners.originOf(binding.workItemId);
  const scope = owners.scopeOf(job.chatId, job.requester);
  const contextScope = owners.contextScope(job.chatId);
  const stopEpoch = owners.stopEpoch(job.chatId);
  if (
    !mandate ||
    !binding ||
    !origin ||
    mandate.rootRunId !== job.workItem ||
    origin.rootRunId !== job.workItem ||
    origin.scope !== contextScope ||
    origin.stopEpoch !== stopEpoch ||
    mandate.chatId !== job.chatId ||
    mandate.botId !== job.botId ||
    mandate.account !== job.requester ||
    !scope ||
    owners.mandates.overLimit(mandate) ||
    !Number.isSafeInteger(mandate.endsAt) ||
    mandate.endsAt <= owners.now() ||
    !owners.current(job.id)
  )
    return null;
  return {
    key: JSON.stringify([
      mandate.workItemId,
      binding.generation,
      mandate.rootRunId,
      mandate.cardId,
      mandate.approvedAt,
      mandate.spendLimitMicros,
      scope,
      contextScope,
      stopEpoch,
    ]),
    expiresAt: mandate.endsAt,
  };
}
