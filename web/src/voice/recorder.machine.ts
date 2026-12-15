import { assign, initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';

export type RecorderEvent =
  | { type: 'start' | 'stop' | 'cancel' }
  | { type: 'granted'; attempt: number }
  | { type: 'denied'; attempt: number }
  | { type: 'started'; attempt: number }
  | { type: 'data'; attempt: number }
  | { type: 'meter'; attempt: number }
  | { type: 'limit'; attempt: number }
  | { type: 'error'; attempt: number }
  | { type: 'stopped'; attempt: number }
  | { type: 'released'; attempt: number };

const effects = [
  'acquire',
  'startRecorder',
  'append',
  'sample',
  'finish',
  'reuseFinish',
  'discard',
  'fail',
  'complete',
] as const;
export type RecorderEffect = (typeof effects)[number];
type Outcome =
  | { disposition: 'applied'; effects: RecorderEffect[] }
  | { disposition: 'refused'; reason: 'not_recording'; recovery: 'start' }
  | { disposition: 'ignored'; reason: 'busy' | 'inactive_observation' | 'stale_attempt' };

type ModelTypes = { context: { attempt: number; cancelEpoch: number }; events: RecorderEvent };
const inactiveObservation = [
  { guard: 'currentAttempt', actions: 'inactive' },
  { actions: 'stale' },
] as const;
export const recorderMachine = setup({
  types: {} as ModelTypes,
  guards: {
    currentAttempt: ({ context, event }) => 'attempt' in event && event.attempt === context.attempt,
  },
  actions: {
    acquire: () => {},
    startRecorder: () => {},
    append: () => {},
    sample: () => {},
    finish: () => {},
    reuseFinish: () => {},
    discard: () => {},
    fail: () => {},
    complete: () => {},
    applied: () => {},
    busy: () => {},
    inactive: () => {},
    stale: () => {},
    notRecording: () => {},
    nextAttempt: assign({ attempt: ({ context }) => context.attempt + 1 }),
    cancelAttempt: assign({ cancelEpoch: ({ context }) => context.cancelEpoch + 1 }),
  },
}).createMachine({
  id: 'voice.recorder',
  initial: 'idle',
  context: { attempt: 0, cancelEpoch: 0 },
  on: {
    start: { actions: 'busy' },
    stop: { actions: 'notRecording' },
    cancel: { actions: ['cancelAttempt', 'applied'] },
    granted: inactiveObservation,
    denied: inactiveObservation,
    started: inactiveObservation,
    data: inactiveObservation,
    meter: inactiveObservation,
    limit: inactiveObservation,
    error: inactiveObservation,
    stopped: inactiveObservation,
    released: inactiveObservation,
  },
  states: {
    idle: { on: { start: { target: 'permission', actions: ['nextAttempt', 'acquire'] } } },
    permission: {
      on: {
        granted: { guard: 'currentAttempt', target: 'starting', actions: 'startRecorder' },
        denied: { guard: 'currentAttempt', target: 'releasing', actions: 'fail' },
        cancel: { target: 'releasing', actions: ['cancelAttempt', 'discard'] },
      },
    },
    starting: {
      on: {
        started: { guard: 'currentAttempt', target: 'recording', actions: 'applied' },
        error: { guard: 'currentAttempt', target: 'releasing', actions: 'fail' },
        stopped: { guard: 'currentAttempt', target: 'releasing', actions: 'fail' },
        data: { guard: 'currentAttempt', actions: 'append' },
        cancel: { target: 'releasing', actions: ['cancelAttempt', 'discard'] },
      },
    },
    recording: {
      on: {
        data: { guard: 'currentAttempt', actions: 'append' },
        meter: { guard: 'currentAttempt', actions: 'sample' },
        stop: { target: 'finalizing', actions: 'finish' },
        limit: { guard: 'currentAttempt', target: 'finalizing', actions: 'finish' },
        error: { guard: 'currentAttempt', target: 'releasing', actions: 'fail' },
        stopped: { guard: 'currentAttempt', target: 'releasing', actions: 'fail' },
        cancel: { target: 'releasing', actions: ['cancelAttempt', 'discard'] },
      },
    },
    finalizing: {
      on: {
        stop: { actions: 'reuseFinish' },
        data: { guard: 'currentAttempt', actions: 'append' },
        stopped: { guard: 'currentAttempt', target: 'releasing', actions: 'complete' },
        error: { guard: 'currentAttempt', target: 'releasing', actions: 'fail' },
        cancel: { target: 'releasing', actions: ['cancelAttempt', 'discard'] },
      },
    },
    releasing: {
      on: { released: { guard: 'currentAttempt', target: 'idle', actions: 'applied' } },
    },
  },
});

export type RecorderSnapshot = SnapshotFrom<typeof recorderMachine>;
export function initialRecorderSnapshot(): RecorderSnapshot {
  return initialTransition(recorderMachine)[0];
}

export function decideRecorder(
  snapshot: RecorderSnapshot,
  event: RecorderEvent,
): Outcome & { snapshot: RecorderSnapshot } {
  const [next, actions] = transition(recorderMachine, snapshot, event);
  if (!actions.length) throw new Error('A recorder event has no declared disposition.');
  const mapped: RecorderEffect[] = [];
  for (const action of actions) {
    if (action.params !== undefined)
      throw new Error(`Unsupported recorder action parameters: ${action.type}`);
    switch (action.type) {
      case 'stale':
        return { snapshot: next, disposition: 'ignored', reason: 'stale_attempt' };
      case 'busy':
        return { snapshot: next, disposition: 'ignored', reason: 'busy' };
      case 'inactive':
        return { snapshot: next, disposition: 'ignored', reason: 'inactive_observation' };
      case 'notRecording':
        return {
          snapshot: next,
          disposition: 'refused',
          reason: 'not_recording',
          recovery: 'start',
        };
      case 'applied':
        break;
      case 'acquire':
      case 'startRecorder':
      case 'append':
      case 'sample':
      case 'finish':
      case 'reuseFinish':
      case 'discard':
      case 'fail':
      case 'complete':
        mapped.push(action.type);
        break;
      default:
        throw new Error(`Unsupported recorder action: ${action.type}`);
    }
  }
  return { snapshot: next, disposition: 'applied', effects: mapped };
}

export const recorderMachineDescriptor = {
  machineId: 'voice.recorder',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'web/src/voice/recorder.ts',
  lifetime: 'local-resource',
  source: 'web/src/voice/recorder.machine.ts#recorderMachine',
  invariants: ['web/test/voice/recorder-resources.test.ts', 'web/e2e/voice.spec.ts'],
  recovery:
    'Local only. Cancel releases handles. A new instance starts idle and never resumes captured audio.',
} as const;
