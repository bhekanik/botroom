import type { AcceptedSubmission, FollowThroughScope, SliceEnd } from './pi-turn.ts';
import type { ConversationView } from '../../notifications/index.ts';
import type { PiEntry } from '../record/pi-entry.ts';
import type { SubmissionStart } from './admission-types.ts';
import type { RequestBrief } from './request-understanding.ts';

export type RunState = ReturnType<typeof createRunState>;
export type PiViewValue = Omit<NonNullable<ConversationView['value']>, 'entries'> & {
  entries: PiEntry[];
};
export type PiViewState = {
  value: PiViewValue;
  subscribe(listener: (value: PiViewValue) => void): () => void;
  dispose(): void;
};

export function createRunState() {
  const preparationAborts = new Map<string, AbortController>();
  return {
    views: new Map<string, PiViewState>(),
    timers: new Map<string, NodeJS.Timeout>(),
    submissionStarts: new Map<string, SubmissionStart>(),
    steering: new Map<string, Map<string, Promise<AcceptedSubmission>>>(),
    closingRuns: new Set<string>(),
    endedSlices: new Map<string, SliceEnd>(),
    followThroughScopes: new Map<string, FollowThroughScope>(),
    activeTools: new Map<string, { tool: string; label?: string }>(),
    runningTools: new Map<string, { tool: string; label?: string }[]>(),
    activeRuns: new Map<string, string>(),
    preparationAborts,
    preparations: {
      begin(runId: string) {
        preparationAborts.get(runId)?.abort();
        const controller = new AbortController();
        preparationAborts.set(runId, controller);
        return controller;
      },
      current(runId: string) {
        const held = preparationAborts.get(runId);
        if (held) return held;
        const controller = new AbortController();
        preparationAborts.set(runId, controller);
        return controller;
      },
      cancel(runId: string) {
        preparationAborts.get(runId)?.abort();
        preparationAborts.delete(runId);
      },
    },
    requestBriefs: new Map<string, RequestBrief>(),
    failedBriefs: new Set<string>(),
    knowledgeQueries: new Map<string, string>(),
    deletingBots: new Set<string>(),
    clearingRoots: new Set<string>(),
    trackedRuns: new Map<string, Promise<void>>(),
  };
}
