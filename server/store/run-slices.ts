import type { RunRow } from './rows.ts';

export const runSliceTransitions = Object.freeze({
  begin: Object.freeze({
    from: Object.freeze([] as const),
    to: Object.freeze(['running'] as const),
  }),
  finish: Object.freeze({
    from: Object.freeze(['running'] as const),
    to: Object.freeze([
      'completed',
      'failed',
      'cancelled',
      'expired',
      'interrupted',
      'unsent',
    ] as const),
  }),
  deadline: Object.freeze({
    from: Object.freeze(['running'] as const),
    to: Object.freeze(['expired'] as const),
  }),
  finishSlice: Object.freeze({
    from: Object.freeze(['running', 'expired'] as const),
    to: Object.freeze(['completed'] as const),
  }),
  readmitUnsubmitted: Object.freeze({
    from: Object.freeze(['running', 'interrupted', 'expired', 'failed'] as const),
    to: Object.freeze(['running'] as const),
  }),
});
export type RunSliceEvent = keyof typeof runSliceTransitions;
export type RunStatus = (typeof runSliceTransitions)[RunSliceEvent]['to'][number];
export type RunSliceVerdict = 'applied' | 'ignored' | 'refused';
export function decideRunSlice(event: RunSliceEvent, from: string, to: string): RunSliceVerdict {
  const rule: { readonly from: readonly string[]; readonly to: readonly string[] } =
    runSliceTransitions[event];
  if (!rule || !rule.to.includes(to)) return 'refused';
  return rule.from.includes(from) ? 'applied' : 'ignored';
}
export function runAtDeadline(run: RunRow, now: number): RunRow {
  const [expired] = runSliceTransitions.deadline.to;
  return run.deadline <= now && decideRunSlice('deadline', run.status, expired) === 'applied'
    ? { ...run, status: expired }
    : run;
}
