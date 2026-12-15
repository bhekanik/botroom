import { assertEvent, assign, initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';

export const DICTATION_MIN_MS = 600;

export type DictationTarget = { draftKey: string; chatId: string | null; context: string | null };

export type DictationEvent =
  | { type: 'tap'; target: DictationTarget }
  | { type: 'cancel' }
  | { type: 'limit' | 'error' }
  | { type: 'ready' | 'blocked' | 'started'; run: number }
  | { type: 'startFailed' | 'failed'; run: number; quiet: boolean }
  | { type: 'clip'; run: number; ms: number }
  | { type: 'transcribed'; run: number; empty: boolean };

const effects = [
  'begin',
  'loadSettings',
  'startRecorder',
  'stopRecorder',
  'awaitClip',
  'tooShort',
  'notReady',
  'transcribe',
  'insert',
  'noSpeech',
  'problem',
  'showError',
  'cancelRecorder',
  'abortTranscription',
  'resetDisplay',
] as const;
export type DictationEffect = (typeof effects)[number];
const knownEffects: ReadonlySet<string> = new Set(effects);
export type DictationOutcome =
  | { disposition: 'applied'; effects: DictationEffect[] }
  | { disposition: 'ignored'; reason: 'busy' | 'inactive_observation' | 'stale_run' };

type ModelTypes = {
  context: { run: number; target: DictationTarget | null };
  events: DictationEvent;
};

const observation = [{ guard: 'currentRun', actions: 'inactive' }, { actions: 'stale' }] as const;
const isCurrent = (context: ModelTypes['context'], event: DictationEvent) =>
  'run' in event && event.run === context.run;
export const dictationMachine = setup({
  types: {} as ModelTypes,
  guards: {
    currentRun: ({ context, event }) => isCurrent(context, event),
    quietFailure: ({ context, event }) =>
      isCurrent(context, event) && 'quiet' in event && event.quiet,
    shortClip: ({ context, event }) =>
      isCurrent(context, event) && event.type === 'clip' && event.ms < DICTATION_MIN_MS,
    clipWithoutDraft: ({ context, event }) => isCurrent(context, event) && !context.target?.context,
    emptyWords: ({ context, event }) =>
      isCurrent(context, event) && event.type === 'transcribed' && event.empty,
  },
  actions: {
    begin: () => {},
    loadSettings: () => {},
    startRecorder: () => {},
    stopRecorder: () => {},
    awaitClip: () => {},
    tooShort: () => {},
    notReady: () => {},
    transcribe: () => {},
    insert: () => {},
    noSpeech: () => {},
    problem: () => {},
    showError: () => {},
    cancelRecorder: () => {},
    abortTranscription: () => {},
    resetDisplay: () => {},
    applied: () => {},
    busy: () => {},
    inactive: () => {},
    stale: () => {},
    claim: assign({
      run: ({ context }) => context.run + 1,
      target: ({ event }) => {
        assertEvent(event, 'tap');
        return event.target;
      },
    }),
    release: assign({ run: ({ context }) => context.run + 1 }),
  },
}).createMachine({
  id: 'voice.dictation',
  initial: 'idle',
  context: { run: 0, target: null },
  on: {
    tap: { actions: 'busy' },
    limit: { actions: 'inactive' },
    error: { actions: 'inactive' },
    ready: observation,
    blocked: observation,
    started: observation,
    startFailed: observation,
    failed: observation,
    clip: observation,
    transcribed: observation,
    cancel: {
      target: '.idle',
      actions: ['release', 'abortTranscription', 'cancelRecorder', 'resetDisplay'],
    },
  },
  states: {
    idle: { on: { tap: { target: 'starting', actions: ['claim', 'begin', 'loadSettings'] } } },
    starting: {
      on: {
        ready: { guard: 'currentRun', actions: 'startRecorder' },
        blocked: { guard: 'currentRun', target: 'idle', actions: 'problem' },
        started: { guard: 'currentRun', target: 'recording', actions: 'applied' },
        startFailed: [
          { guard: 'quietFailure', target: 'idle', actions: 'applied' },
          { guard: 'currentRun', target: 'idle', actions: 'showError' },
        ],
        limit: { target: 'transcribing', actions: 'awaitClip' },
        error: { target: 'transcribing', actions: 'awaitClip' },
      },
    },
    recording: {
      on: {
        tap: { target: 'transcribing', actions: 'stopRecorder' },
        limit: { target: 'transcribing', actions: 'awaitClip' },
        error: { target: 'transcribing', actions: 'awaitClip' },
      },
    },
    transcribing: {
      on: {
        clip: [
          { guard: 'shortClip', target: 'idle', actions: 'tooShort' },
          { guard: 'clipWithoutDraft', target: 'idle', actions: 'notReady' },
          { guard: 'currentRun', actions: 'transcribe' },
        ],
        transcribed: [
          { guard: 'emptyWords', target: 'idle', actions: 'noSpeech' },
          { guard: 'currentRun', target: 'idle', actions: 'insert' },
        ],
        failed: [
          { guard: 'quietFailure', actions: 'applied' },
          { guard: 'currentRun', target: 'idle', actions: 'showError' },
        ],
        startFailed: [
          { guard: 'quietFailure', target: 'idle', actions: 'applied' },
          { guard: 'currentRun', target: 'idle', actions: 'showError' },
        ],
      },
    },
  },
});

export type DictationSnapshot = SnapshotFrom<typeof dictationMachine>;
export type DictationPhase = 'idle' | 'starting' | 'recording' | 'transcribing';
export function initialDictationSnapshot(): DictationSnapshot {
  return initialTransition(dictationMachine)[0];
}
export function dictationPhase(snapshot: DictationSnapshot): DictationPhase {
  return snapshot.value as DictationPhase;
}

export function decideDictation(
  snapshot: DictationSnapshot,
  event: DictationEvent,
): DictationOutcome & { snapshot: DictationSnapshot } {
  const [next, actions] = transition(dictationMachine, snapshot, event);
  if (!actions.length) throw new Error('A dictation event has no declared disposition.');
  const mapped: DictationEffect[] = [];
  for (const action of actions) {
    if (action.params !== undefined)
      throw new Error(`Unsupported dictation action parameters: ${action.type}`);
    switch (action.type) {
      case 'stale':
        return { snapshot: next, disposition: 'ignored', reason: 'stale_run' };
      case 'busy':
        return { snapshot: next, disposition: 'ignored', reason: 'busy' };
      case 'inactive':
        return { snapshot: next, disposition: 'ignored', reason: 'inactive_observation' };
      case 'applied':
        break;
      default:
        if (!knownEffects.has(action.type))
          throw new Error(`Unsupported dictation action: ${action.type}`);
        mapped.push(action.type as DictationEffect);
    }
  }
  return { snapshot: next, disposition: 'applied', effects: mapped };
}

export const dictationMachineDescriptor = {
  machineId: 'voice.dictation',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'web/src/voice/use-dictation.ts',
  lifetime: 'local-resource',
  source: 'web/src/voice/dictation.machine.ts#dictationMachine',
  invariants: ['web/test/voice/use-dictation.test.tsx'],
  recovery:
    'Local only. Cancel and leaving the page end the run and drop every late answer. A new hook starts idle and never resumes a recording.',
} as const;
