import { describeAction } from './action-log.ts';
import type { ActionDecision, ActionLogClose, ActionStep } from './action-log.ts';
import { hostOf } from './lease-state.ts';
import type { ComputerManager } from './manager.ts';
import type { ComputerAction, ComputerRecord } from './records.ts';

export type LoggedStep =
  | ComputerAction
  | { file: 'file_read' | 'file_write'; target: string | null }
  | { state: 'browser.restart' };

function stepOf(step: LoggedStep): ActionStep {
  if ('file' in step) return { op: step.file, host: null, url: null, target: step.target };
  if ('state' in step) return { op: step.state, host: null, url: null, target: null };
  return describeAction(step);
}

export function logOpen(
  manager: ComputerManager,
  c: ComputerRecord,
  jobId: string,
  step: LoggedStep,
  actor: string | null = null,
  decision: ActionDecision = 'allowed',
  reason: string | null = null,
  at?: number,
): number | null {
  return manager.onActionOpen({
    computerId: c.id,
    botId: c.botId ?? null,
    jobId,
    hostId: hostOf(c),
    profile: c.profile ?? 'general',
    revision: c.controlRevision ?? 0,
    actor: actor ?? 'bot',
    step: stepOf(step),
    decision,
    reason,
    ...(at === undefined ? {} : { at }),
  });
}

export function logRestarts(
  manager: ComputerManager,
  c: ComputerRecord,
  jobId: string,
  agoMs: readonly number[],
): void {
  for (const ago of agoMs)
    logClose(
      manager,
      logOpen(
        manager,
        c,
        jobId,
        { state: 'browser.restart' },
        'host',
        'allowed',
        null,
        manager.now() - ago,
      ),
      { outcome: 'ok' },
    );
}

export function logClose(manager: ComputerManager, id: number | null, end: ActionLogClose): void {
  if (id !== null) manager.onActionClose(id, end);
}
