import { isReasonCode, reasonCodesOf } from '../../contracts/index.ts';

import type { ReasonCode } from '../../contracts/index.ts';

export type DeliveryOutcome = 'accepted' | 'not_accepted' | 'unknown';
export type DeliveryReasonCode = ReasonCode;
export type DeliveryEnding = { result?: string | null; failure?: string | null; error?: unknown };
type RefusalDetail = { code?: unknown; outcome?: unknown } | null | undefined;

export type DeliveryVerdict = { outcome: DeliveryOutcome; reasonCode: DeliveryReasonCode | null };

const RUN_FAILURES: readonly unknown[] = reasonCodesOf('model').filter(
  (code) => code !== 'cancelled' && code !== 'restart',
);

export function deliveryOutcome({
  result = null,
  failure = null,
  error = null,
}: DeliveryEnding = {}): DeliveryVerdict {
  if (result === 'delivered' && !failure) return { outcome: 'accepted', reasonCode: null };
  if (failure === 'stopped' || failure === 'cancelled')
    return { outcome: 'not_accepted', reasonCode: 'cancelled' };
  if (failure === 'desk_deleted' || failure === 'run_failed')
    return { outcome: 'not_accepted', reasonCode: null };
  if (isReasonCode(failure) && RUN_FAILURES.includes(failure))
    return { outcome: 'not_accepted', reasonCode: failure };
  if (
    failure === 'refused' &&
    (error as RefusalDetail)?.code !== 'outcome_unknown' &&
    (error as RefusalDetail)?.outcome !== 'unknown'
  )
    return { outcome: 'not_accepted', reasonCode: null };
  return { outcome: 'unknown', reasonCode: 'outcome_unknown' };
}
