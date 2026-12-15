import { WorkItemLifecycleError } from './work-items.machine.ts';
import { WORK_LIMITS } from './work-item-records.ts';

export function changed(result: { changes: number | bigint }): void {
  if (result.changes !== 1)
    throw new WorkItemLifecycleError(
      'work_item_revision',
      'This work item changed. Read it again before updating it.',
      'read_current_work',
    );
}

export function refused(reason: string, eventType: string): never {
  if (reason === 'paused')
    throw new WorkItemLifecycleError(
      'work_item_paused',
      'This work item is paused. Only its owner can resume it.',
      'read_current_work',
    );
  if (reason === 'closed')
    throw new WorkItemLifecycleError(
      'work_item_closed',
      `That work item is already closed.${eventType === 'outcome' ? ' Record a run-only outcome without workItemId.' : ''}`,
      eventType === 'outcome' ? 'omit_work_item' : 'read_current_work',
    );
  if (reason === 'revision')
    throw new WorkItemLifecycleError(
      'work_item_revision',
      `This work item changed. Read it again before ${eventType === 'close' ? 'closing' : 'updating'} it.`,
      'read_current_work',
    );
  const required: Record<string, string> = {
    waiting_data: 'A waiting item needs waitingOn, nextActionAt or a next action.',
    blocked_data: 'A blocked item needs waitingOn or a next action.',
    close_evidence: `Evidence or reason must be 1 to ${WORK_LIMITS.evidence} characters.`,
    outcome_wait: 'A wait outcome needs waitingOn or wakeAt.',
    outcome_continue: 'A continue outcome needs the next action.',
    outcome_done: 'A done outcome needs evidence.',
    outcome_blocked: 'A blocked outcome needs waitingOn or the next action.',
    outcome_ask: 'An ask outcome needs waitingOn: the person or decision you are waiting for.',
  };
  if (Object.hasOwn(required, reason))
    throw new WorkItemLifecycleError(
      `work_item_${reason}`,
      required[reason]!,
      'supply_required_data',
    );
  throw new WorkItemLifecycleError(
    'work_item_event',
    'This event cannot change the work item. Nothing was saved.',
    'read_current_work',
  );
}
