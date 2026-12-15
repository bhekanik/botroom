import {
  BotSchedules,
  GoalAction,
  GoalActed,
  ScheduleChangeDecided,
  ScheduleCreate,
  ScheduleCreated,
  ScheduleDecided,
  ScheduleDecision,
  ScheduleDelete,
  ScheduleDeleted,
  ScheduleEdit,
  ScheduleEdited,
  ScheduleEnable,
  Schedule,
  SchedulePreview,
  ScheduleRun,
  ScheduleRunStarted,
  ScheduleSkip,
  ScheduleSnooze,
  SchedulePreviewed,
  ScheduleStanding,
  ScheduleStandingSet,
  StandingUndone,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';
import { requireBot } from '../access/index.ts';

export type ScheduleDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  seeBot: (principal: Principal, botId: string) => void;
  list: (principal: Principal, botId: string) => unknown;
  preview: (principal: Principal, spec: z.infer<typeof SchedulePreview>['spec']) => unknown;
  create: (
    principal: Principal,
    chatId: string,
    change: Omit<z.infer<typeof ScheduleCreate>, 'confirmed'>,
  ) => unknown;
  enable: (principal: Principal, scheduleId: string, enabled: boolean) => unknown;
  run: (principal: Principal, scheduleId: string, change: { operationId: string }) => unknown;
  snooze: (principal: Principal, scheduleId: string, minutes: 15 | 30 | 60) => unknown;
  skipNext: (principal: Principal, scheduleId: string) => unknown;
  edit: (principal: Principal, scheduleId: string, change: z.infer<typeof ScheduleEdit>) => unknown;
  remove: (
    principal: Principal,
    scheduleId: string,
    change: { expectedRevision?: number },
  ) => unknown;
  setStanding: (
    principal: Principal,
    scheduleId: string,
    change: z.infer<typeof ScheduleStanding>,
  ) => unknown;
  undoStanding: (principal: Principal, actionId: string) => Promise<unknown>;
  actOnGoal: (principal: Principal, workItemId: string, action: 'stop' | 'raise') => unknown;
  decideProposal: (principal: Principal, proposalId: string, approved: boolean) => unknown;
  decideChanges: (principal: Principal, changeId: string, approved: boolean) => unknown;
};

export function createScheduleApplication(deps: ScheduleDependencies) {
  async function write<T, R>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<T>>[0],
    input: unknown,
    run: (change: T) => unknown,
    out: { parse: (value: unknown) => R },
  ) {
    const change = parseInput(schema, input, shape);
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    let result: unknown;
    try {
      result = await run(change);
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  async function read<R>(
    principal: Principal,
    botId: string,
    run: () => unknown,
    out: { parse: (value: unknown) => R },
  ) {
    await deps.assertPrincipal(principal);
    deps.seeBot(principal, botId);
    requireBot(principal, 'read', botId, 'Bot');
    let result: unknown;
    try {
      result = run();
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  return {
    readSchedules: (principal: Principal, botId: string) =>
      read(principal, botId, () => deps.list(principal, botId), BotSchedules),
    previewSchedule: (principal: Principal, input: unknown) =>
      write(
        principal,
        'preview a schedule',
        '{spec}',
        SchedulePreview,
        input,
        ({ spec }) => deps.preview(principal, spec),
        SchedulePreviewed,
      ),
    createSchedule: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'create a schedule',
        '{prompt, spec, confirmed: true, requestId}',
        ScheduleCreate,
        input,
        ({ confirmed: _confirmed, ...change }) => deps.create(principal, chatId, change),
        ScheduleCreated,
      ),
    enableSchedule: (principal: Principal, scheduleId: string, input: unknown) =>
      write(
        principal,
        'pause or resume a schedule',
        '{enabled}',
        ScheduleEnable,
        input,
        ({ enabled }) => deps.enable(principal, scheduleId, enabled),
        Schedule,
      ),
    runSchedule: (principal: Principal, scheduleId: string, input: unknown) =>
      write(
        principal,
        'run a schedule now',
        '{operationId}',
        ScheduleRun,
        input,
        (change) => deps.run(principal, scheduleId, change),
        ScheduleRunStarted,
      ),
    snoozeSchedule: (principal: Principal, scheduleId: string, input: unknown) =>
      write(
        principal,
        'snooze a schedule',
        '{minutes}',
        ScheduleSnooze,
        input,
        ({ minutes }) => deps.snooze(principal, scheduleId, minutes),
        Schedule,
      ),
    skipSchedule: (principal: Principal, scheduleId: string, input: unknown) =>
      write(
        principal,
        'skip the next run of a schedule',
        '{}',
        ScheduleSkip,
        input,
        () => deps.skipNext(principal, scheduleId),
        Schedule,
      ),
    editSchedule: (principal: Principal, scheduleId: string, input: unknown) =>
      write(
        principal,
        'edit a schedule',
        '{prompt?, spec?, expectedRevision}',
        ScheduleEdit,
        input,
        (change) => deps.edit(principal, scheduleId, change),
        ScheduleEdited,
      ),
    deleteSchedule: (principal: Principal, scheduleId: string, input: unknown) =>
      write(
        principal,
        'delete a schedule',
        '{expectedRevision?}',
        ScheduleDelete,
        input,
        (change) => deps.remove(principal, scheduleId, change),
        ScheduleDeleted,
      ),
    setScheduleStanding: (principal: Principal, scheduleId: string, input: unknown) =>
      write(
        principal,
        'change what a watch does on its own',
        '{standing, expectedRevision}',
        ScheduleStanding,
        input,
        (change) => deps.setStanding(principal, scheduleId, change),
        ScheduleStandingSet,
      ),
    undoStandingAction: async (principal: Principal, actionId: string) => {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'undo an action a watch did on its own');
      let result: unknown;
      try {
        result = await deps.undoStanding(principal, actionId);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return StandingUndone.parse(result);
    },
    actOnGoal: (principal: Principal, workItemId: string, input: unknown) =>
      write(
        principal,
        'stop a goal or raise its limit',
        '{action}',
        GoalAction,
        input,
        ({ action }) => deps.actOnGoal(principal, workItemId, action),
        GoalActed,
      ),
    decideScheduleProposal: (principal: Principal, proposalId: string, input: unknown) =>
      write(
        principal,
        'decide a schedule',
        '{approved}',
        ScheduleDecision,
        input,
        ({ approved }) => deps.decideProposal(principal, proposalId, approved),
        ScheduleDecided,
      ),
    decideScheduleChange: (principal: Principal, changeId: string, input: unknown) =>
      write(
        principal,
        'decide schedule changes',
        '{approved}',
        ScheduleDecision,
        input,
        ({ approved }) => deps.decideChanges(principal, changeId, approved),
        ScheduleChangeDecided,
      ),
  };
}
export type ScheduleApplication = ReturnType<typeof createScheduleApplication>;
