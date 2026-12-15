import { reasonCodesOf } from '../../contracts/index.ts';

import type { JobAuthorization } from './collaborators.ts';
import type { Job } from './job-records.ts';

const JOB_REASONS: readonly unknown[] = reasonCodesOf('job');

export function refusalReason(authorization: JobAuthorization | null | undefined): string {
  if (JOB_REASONS.includes(authorization?.reasonCode)) return authorization!.reasonCode!;
  if (authorization?.cardStatus === 'expired') return 'approval_expired';
  if (authorization?.cardStatus === 'cancelled') return 'cancelled';
  return 'approval_denied';
}

export function settledReason(
  status: string,
  job: Pick<Job, 'status' | 'reasonCode'>,
): string | null {
  if (status === 'completed') return null;
  if (status === 'needs_review') return 'dispatch_unconfirmed';
  if (job.status === 'cancelling' && JOB_REASONS.includes(job.reasonCode)) return job.reasonCode!;
  return status === 'cancelled' ? 'cancelled' : 'failed';
}
