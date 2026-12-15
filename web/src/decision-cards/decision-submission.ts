const ACCEPT_GRACE_MS = 15_000;

export type Submission = { busy: boolean; accepted: { verb: string; at: number } | null };
export const idleSubmission: Submission = { busy: false, accepted: null };
export type SubmissionEvent =
  | { type: 'begin' }
  | { type: 'accept'; verb?: string; at: number }
  | { type: 'end' };
export type SubmissionOutcome =
  | { disposition: 'applied'; submission: Submission }
  | { disposition: 'refused'; reason: 'busy'; submission: Submission }
  | { disposition: 'ignored'; reason: 'not_busy'; submission: Submission };

export function reduceSubmission(
  submission: Submission,
  event: SubmissionEvent,
): SubmissionOutcome {
  if (event.type === 'begin')
    return submission.busy
      ? { disposition: 'refused', reason: 'busy', submission }
      : { disposition: 'applied', submission: { ...submission, busy: true } };
  if (!submission.busy) return { disposition: 'ignored', reason: 'not_busy', submission };
  if (event.type === 'accept')
    return {
      disposition: 'applied',
      submission: event.verb
        ? { ...submission, accepted: { verb: event.verb, at: event.at } }
        : submission,
    };
  return { disposition: 'applied', submission: { ...submission, busy: false } };
}

export const acceptedVerb = (submission: Submission, now: number): string | null =>
  submission.accepted && now - submission.accepted.at < ACCEPT_GRACE_MS
    ? submission.accepted.verb
    : null;
