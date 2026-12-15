import { isReasonCode, plainReason, reasonStep } from './failure-reasons.ts';
import type { ReasonStep } from './failure-reasons.ts';

export type EndingOutcome = 'accepted' | 'not_accepted' | 'unknown';
export type Ending = {
  outcome: EndingOutcome;
  reasonCode: string | null;
  failure: string | null;
  provider: string | null;
};

const UNCODED: Readonly<Record<string, string>> = Object.freeze({
  desk_deleted: 'The conversation it was for no longer exists',
  refused: 'Botroom refused to start it',
  run_failed: 'The run failed and Botroom has no reason for it',
});

export function endingSentence(
  ending: Ending,
  providerLabel = ending.provider ?? undefined,
): string {
  if (ending.outcome === 'accepted') return 'Delivered';
  if (isReasonCode(ending.reasonCode)) return plainReason(ending.reasonCode, providerLabel);
  return UNCODED[ending.failure ?? ''] ?? 'It did not arrive, and Botroom has no reason for it';
}

export const endingStep = (ending: Ending): ReasonStep | null =>
  ending.outcome === 'accepted' ? null : reasonStep(ending.reasonCode, ending.provider);
