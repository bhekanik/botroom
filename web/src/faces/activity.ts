export const ACTIVITY_STATES = [
  'idle',
  'thinking',
  'writing',
  'working',
  'waiting',
  'needs-you',
  'done',
  'failed',
  'offline',
  'dreaming',
] as const;
export type ActivityState = (typeof ACTIVITY_STATES)[number];

export const ACTIVITY_PRIORITY: readonly Exclude<ActivityState, 'done'>[] = [
  'needs-you',
  'failed',
  'working',
  'writing',
  'thinking',
  'waiting',
  'dreaming',
  'offline',
  'idle',
];

export type Activity = {
  state: ActivityState;
  chatId: string | null;
  label: string;
  since: string | null;
  needsYou: number;
};

export function strongest(
  states: readonly Exclude<ActivityState, 'done'>[],
): Exclude<ActivityState, 'done'> {
  for (const state of ACTIVITY_PRIORITY) if (states.includes(state)) return state;
  return 'idle';
}
