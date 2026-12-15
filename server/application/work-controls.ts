import { WorkControl, WorkControlled } from '../../contracts/index.ts';
import type { WorkControlInput } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import type { WorkItem } from '../work/index.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';

export type WorkControlPort = {
  canControl(account: string, workItemId: string): boolean;
  pause(account: string, workItemId: string, input: WorkControlInput): Promise<{ item: WorkItem }>;
  resume(account: string, workItemId: string, input: WorkControlInput): Promise<{ item: WorkItem }>;
};

export function createWorkControlApplication({
  assertPrincipal,
  workControls,
}: {
  assertPrincipal: (principal: Principal) => Promise<void>;
  workControls: WorkControlPort;
}) {
  async function change(
    action: 'pause' | 'resume',
    principal: Principal,
    workItemId: string,
    input: unknown,
  ) {
    await assertPrincipal(principal);
    sessionOnly(principal, `${action} work`);
    const command = parseInput(WorkControl, input, '{operationId, expectedRevision}');
    let result: { item: WorkItem };
    try {
      result = await workControls[action](principal.account, workItemId, command);
    } catch (error) {
      return runtimeFailure(error);
    }
    await assertPrincipal(principal);
    return WorkControlled.parse({
      item: { ...result.item, canControl: workControls.canControl(principal.account, workItemId) },
    });
  }
  return {
    pauseWorkItem: (principal: Principal, workItemId: string, input: unknown) =>
      change('pause', principal, workItemId, input),
    resumeWorkItem: (principal: Principal, workItemId: string, input: unknown) =>
      change('resume', principal, workItemId, input),
  };
}

export type WorkControlApplication = ReturnType<typeof createWorkControlApplication>;
