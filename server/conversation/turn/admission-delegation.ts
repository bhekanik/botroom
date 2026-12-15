import { delegationStillAuthorized } from '../delegation.ts';
import type { RunRow } from '../../store/index.ts';
import type { ParentRun } from './pi-turn.ts';
import type { AdmissionDeps, GroupDelivery, ScheduledTask } from './admission-types.ts';

export function assertDelegationAdmission<
  Scheduled extends ScheduledTask,
  Delivery extends GroupDelivery,
>(deps: AdmissionDeps<Scheduled, Delivery>, id: string, parentRun: ParentRun | null) {
  const { store, policy } = deps;
  const chat = store.chat(id);
  const parent = store.chat(chat.parentId as string);
  const permission = policy.decide({ action: 'delegate', resource: chat.botId }, [
    ...parent.lineage,
    parent.botId,
  ]);
  if (
    !delegationStillAuthorized({
      decision: permission.decision,
      parentRun,
      status:
        parentRun &&
        (
          store.db.prepare('SELECT status FROM runs WHERE id=?').get(parentRun.id as string) as
            | Pick<RunRow, 'status'>
            | undefined
        )?.status,
      now: Date.now(),
    })
  )
    throw new Error('Delegation no longer authorized at admission.');
}
