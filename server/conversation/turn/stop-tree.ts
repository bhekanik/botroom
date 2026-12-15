import type { RunRow } from '../../store/index.ts';

export const STOP_STEPS = Object.freeze([
  'schedules',
  'goals',
  'acknowledgement',
  'preparation',
  'dream',
  'activeRun',
  'epoch',
  'children',
  'timer',
  'execution',
  'continuations',
  'todo',
  'settings',
  'skills',
  'reminders',
  'interactions',
  'requests',
  'credentials',
  'policy',
  'run',
] as const);
export type StopStep = (typeof STOP_STEPS)[number];
export type StopScope = {
  id: string;
  stoppedRun: RunRow | null | undefined;
  children: Array<{ id: string }>;
};
export type StopSteps = Record<StopStep, (scope: StopScope) => unknown>;

export async function runStop(
  id: string,
  steps: StopSteps,
  settle: (scope: StopScope) => Promise<unknown>,
) {
  const names = Object.keys(steps);
  if (
    names.length !== STOP_STEPS.length ||
    STOP_STEPS.some((name, index) => names[index] !== name || typeof steps[name] !== 'function')
  ) {
    throw new Error(`Stop steps must be exactly: ${STOP_STEPS.join(', ')}.`);
  }
  const scope: StopScope = { id, stoppedRun: null, children: [] };
  for (const name of STOP_STEPS) steps[name](scope);
  await settle(scope);
}
