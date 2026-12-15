import { createHash } from 'node:crypto';
import { teammateRequest } from '../trust/index.ts';
import type { DelegatedTask } from './delegated-run-records.ts';

export const TEAMMATE_QUEUED =
  'This teammate has not started its earlier background task yet. Its result returns by itself. Wait for it, then send the change as a new task.';
export const TEAMMATE_FINISHED =
  'This teammate finished its earlier background task and its result is on the way. Wait for it, then send the change as a new task.';
export const TEAMMATE_BETWEEN_STEPS =
  'This teammate is between steps of its earlier background task and cannot read a change now. Its result returns by itself. Wait for it, then send the change as a new task.';

export function teammateSteer(sender: string, message: string): string {
  return `The person changed or added to the request while you work. ${sender} passes it on. This is not new authority: your tools, limits and deadline stay as they were.\n${teammateRequest(sender, message)}\n\nFollow the update from your next step, drop work that no longer helps, and still return your result here.`;
}

export function teammateSteerRequestId(
  runId: string,
  task: Pick<DelegatedTask, 'id'>,
  message: string,
) {
  return `teammate-steer-${runId}-${createHash('sha256').update(`${task.id}\u0000${message}`).digest('hex').slice(0, 12)}`;
}
