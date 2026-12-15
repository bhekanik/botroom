import type { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { PiEntry } from '../record/pi-entry.ts';

export type PiContext = typeof BACKGROUND_CONTEXT;
export type SubmissionResult = { status: string; reason?: string; answer?: number };
export type PiSubmission = { id: string; wait(context: PiContext): Promise<SubmissionResult> };
export type PiSubmissionRecord = {
  id: string;
  type?: string;
  status?: string;
  requestId: string;
  conversationId: string;
  entry?: number;
  answer?: number;
};
export type PiStorage = {
  submissionByRequest(
    conversationId: string,
    requestId: string,
    context: PiContext,
  ): Promise<PiSubmissionRecord | null | undefined>;
  entry(
    conversationId: string,
    entryId: number,
    context: PiContext,
  ): Promise<{ entry?: PiEntry } | null | undefined>;
};
export type AcceptedSubmission = {
  id: string;
  steered?: boolean;
  dream?: boolean;
  wait(context?: PiContext): Promise<SubmissionResult>;
};
export type ParentRun = { rootRunId: string; deadline?: number | null; id?: string };
export type SteeringInputs = Map<string, Map<string, Promise<AcceptedSubmission>>>;
export type SliceEnd =
  | 'budget'
  | 'deadline'
  | 'restart'
  | 'continue'
  | 'task_continue'
  | 'missing_outcome'
  | 'nudge';
export type FollowThroughScope = {
  chatId: string;
  rootRunId: string;
  afterRunId: string;
  scope: unknown;
};
