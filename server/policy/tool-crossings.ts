import { WORKSPACE_OWNER } from '../access/index.ts';
import { decideTrust } from '../trust/index.ts';
import type { TrustReview, TrustDecision } from '../trust/index.ts';
import type { CrossingSubject, UsedCrossing } from './policy-records.ts';
import type { Policy } from './policy.ts';
import { jobTrustLabels } from './request-labels.ts';
import type { Crossing } from './tool-sinks.ts';

export function decideCrossing(
  policy: Policy,
  job: CrossingSubject,
  crossing: Crossing,
  principals: string[] | undefined,
  level: string | null,
  effect: (TrustReview & { revision?: number }) | null,
): TrustDecision {
  const account = job.requester ?? WORKSPACE_OWNER,
    now = Date.now();
  let delegated: { grants: string[] } | null = null,
    refusal: string | null = null;
  try {
    if (crossing.sink !== 'local_read')
      delegated = policy.delegatedAuthority?.(job, crossing.workItem ?? job.workItem) ?? null;
  } catch (error) {
    refusal =
      error instanceof Error
        ? error.message
        : 'The original teammate authority could not be checked.';
  }
  const owned =
    !policy.owns || policy.owns(account, job.botId)
      ? policy.capabilitiesFor(account, job.botId, now)
      : [];
  const live = owned.filter(
    (row) =>
      (!Array.isArray(job.grants) || job.grants.includes(row.id)) &&
      (!delegated || delegated.grants.includes(row.id)),
  );
  const carried =
    crossing.capabilityId && (!delegated || delegated.grants.includes(crossing.capabilityId))
      ? policy.capability(crossing.capabilityId)
      : null;
  const capabilities = carried ? [carried, ...live.filter((row) => row.id !== carried.id)] : live;
  const decision = decideTrust({
    action: {
      ...crossing,
      ...(typeof job.workItem === 'string' && job.workItem ? { workItem: job.workItem } : {}),
      account,
      botId: job.botId,
      lineage: principals,
      now,
    },
    labels: jobTrustLabels(job),
    capabilities,
    rules: [],
    environment: {
      level,
      autoReview: policy.autoReview,
      unattended: job.unattended === 1,
      queueUnattended: job.queueUnattended === true,
      effect,
      now,
    },
  });
  return refusal
    ? { ...decision, decision: 'deny', reason: refusal, capabilityId: null }
    : decision;
}

export function recordCrossing(
  policy: Policy,
  job: CrossingSubject,
  crossing: UsedCrossing,
  trust: Pick<TrustDecision, 'capabilityId' | 'reason'>,
): string | null {
  try {
    policy.recordCapabilityUse({
      capability: policy.capability(trust.capabilityId),
      job,
      action: { ...crossing, reason: trust.reason },
    });
    return null;
  } catch {
    return 'The crossing could not be recorded.';
  }
}
