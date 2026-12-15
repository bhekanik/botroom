export type Next =
  | 'inspect'
  | 'operator_review'
  | 'wait_for_host'
  | 'keep_working'
  | 'resume_on_acquire'
  | 'pause'
  | 'refresh_tokens'
  | 'upgrade'
  | 'none'
  | 'adopt_fenced';

export type RecoveryCaseId =
  | 'adopt_allocation'
  | 'create_outcome_unknown'
  | 'host_offline_stopped'
  | 'host_offline_working'
  | 'status_unknown'
  | 'identity_mismatch'
  | 'provider_paused'
  | 'provider_running'
  | 'restore_running'
  | 'upgrade_persistent'
  | 'pause_unresolved_action'
  | 'pause_unneeded'
  | 'refresh_tokens'
  | 'leave_running'
  | 'unknown_state'
  | 'adopt_orphan'
  | 'skip_known'
  | 'skip_home_removal';

export type RecoveryCase = {
  id: RecoveryCaseId;
  stage: 'allocation' | 'inspect_failed' | 'identity' | 'observed' | 'running' | 'inventory';
  when: string;
  next: Next;
  effect: {
    state?: 'error' | 'paused' | 'running';
    problem?: string | null;
    fence?: string;
    identityMismatch?: true;
  };
};

export const RECOVERY_CASES: readonly RecoveryCase[] = Object.freeze([
  {
    id: 'adopt_allocation',
    stage: 'allocation',
    when: 'The computer has no provider ID and the provider lists exactly one computer with its operation and computer labels.',
    next: 'inspect',
    effect: { problem: 'recovered_allocation' },
  },
  {
    id: 'create_outcome_unknown',
    stage: 'allocation',
    when: 'The computer has no provider ID and the provider lists none, or more than one, matching its labels.',
    next: 'operator_review',
    effect: { state: 'error', problem: 'create_outcome_unknown' },
  },
  {
    id: 'host_offline_stopped',
    stage: 'inspect_failed',
    when: 'The host refused definitively and the computer is stopped with no lease. Nothing can have changed.',
    next: 'wait_for_host',
    effect: { problem: 'host_offline' },
  },
  {
    id: 'host_offline_working',
    stage: 'inspect_failed',
    when: 'The host refused definitively and a household computer holds a lease, is running and has no action in flight.',
    next: 'keep_working',
    effect: { problem: 'host_offline' },
  },
  {
    id: 'status_unknown',
    stage: 'inspect_failed',
    when: 'The provider could not be read, or answered with a state this release does not name, and no case above applies.',
    next: 'operator_review',
    effect: { state: 'error', problem: 'provider_status_unknown' },
  },
  {
    id: 'identity_mismatch',
    stage: 'identity',
    when: "The provider computer does not carry this computer's ID and labels, or does not exist.",
    next: 'operator_review',
    effect: {
      state: 'error',
      fence: 'provider_identity_or_existence_unknown',
      identityMismatch: true,
    },
  },
  {
    id: 'provider_paused',
    stage: 'observed',
    when: 'The provider confirms the computer is paused. Any lease ends first; the job is in review for an action in flight.',
    next: 'resume_on_acquire',
    effect: { state: 'paused', problem: null },
  },
  {
    id: 'provider_running',
    stage: 'observed',
    when: 'The provider confirms the computer is running.',
    next: 'inspect',
    effect: {},
  },
  {
    id: 'restore_running',
    stage: 'running',
    when: 'A household computer with a current lease and no action in flight was marked unknown or offline, and the provider shows it running.',
    next: 'none',
    effect: { state: 'running', problem: null },
  },
  {
    id: 'upgrade_persistent',
    stage: 'running',
    when: 'A running leased computer, with no action in flight, whose host can keep it running through a host outage.',
    next: 'upgrade',
    effect: {},
  },
  {
    id: 'pause_unresolved_action',
    stage: 'running',
    when: "The provider shows it running while an action's outcome is unknown.",
    next: 'pause',
    effect: { problem: 'action_outcome_unknown' },
  },
  {
    id: 'pause_unneeded',
    stage: 'running',
    when: 'The provider shows it running but no lease holds it, it has expired, it is idle, or its state is not running.',
    next: 'pause',
    effect: { problem: 'idle_or_recovery_or_budget' },
  },
  {
    id: 'refresh_tokens',
    stage: 'running',
    when: 'A running household computer whose job still needs it.',
    next: 'refresh_tokens',
    effect: {},
  },
  {
    id: 'leave_running',
    stage: 'running',
    when: 'A running computer that holds a lease and needs nothing.',
    next: 'none',
    effect: {},
  },
  {
    id: 'unknown_state',
    stage: 'observed',
    when: 'The provider reports a state other than running or paused.',
    next: 'operator_review',
    effect: { state: 'error', problem: 'provider_status_unknown' },
  },
  {
    id: 'adopt_orphan',
    stage: 'inventory',
    when: 'A computer labelled for this workspace is in the provider list and no record names it.',
    next: 'adopt_fenced',
    effect: {},
  },
  {
    id: 'skip_known',
    stage: 'inventory',
    when: 'A record already names this provider computer, or its labels name another workspace.',
    next: 'none',
    effect: {},
  },
  {
    id: 'skip_home_removal',
    stage: 'inventory',
    when: 'The computer belongs to a deleted bot whose removal is queued.',
    next: 'none',
    effect: {},
  },
] satisfies RecoveryCase[]);

const byId = new Map(RECOVERY_CASES.map((item) => [item.id, item]));
export function recoveryRow(id: RecoveryCaseId): RecoveryCase {
  const row = byId.get(id);
  if (!row) throw new Error(`Unknown computer recovery case: ${id}.`);
  return row;
}

export type RecoveryFacts =
  | { stage: 'allocation'; matches: number }
  | {
      stage: 'inspect_failed';
      definitive: boolean;
      state: string;
      leased: boolean;
      persistent: boolean;
      actionPending: boolean;
    }
  | { stage: 'identity'; owned: boolean }
  | { stage: 'observed'; providerState: string }
  | {
      stage: 'running';
      persistent: boolean;
      leased: boolean;
      actionPending: boolean;
      identityMismatch: boolean;
      problem: string | null;
      state: string;
      expired: () => boolean;
      idle: () => boolean;
      needed: () => boolean;
      canUpgrade: () => boolean;
    }
  | { stage: 'inventory'; known: boolean; sameWorkspace: boolean; homeRemoval: boolean };

export function recoveryCase(
  facts: RecoveryFacts,
  step: 'restore' | 'upgrade' | 'settle' = 'settle',
): RecoveryCaseId | null {
  switch (facts.stage) {
    case 'allocation':
      return facts.matches === 1 ? 'adopt_allocation' : 'create_outcome_unknown';
    case 'inspect_failed':
      if (facts.definitive && facts.state === 'paused' && !facts.leased)
        return 'host_offline_stopped';
      if (
        facts.definitive &&
        facts.persistent &&
        facts.leased &&
        !facts.actionPending &&
        facts.state === 'running'
      )
        return 'host_offline_working';
      return 'status_unknown';
    case 'identity':
      return facts.owned ? null : 'identity_mismatch';
    case 'observed':
      return facts.providerState === 'paused'
        ? 'provider_paused'
        : facts.providerState === 'running'
          ? 'provider_running'
          : 'unknown_state';
    case 'running':
      if (step === 'restore') {
        return facts.persistent &&
          facts.leased &&
          !facts.actionPending &&
          !facts.identityMismatch &&
          ['provider_status_unknown', 'host_offline'].includes(facts.problem ?? '')
          ? 'restore_running'
          : null;
      }
      if (step === 'upgrade')
        return !facts.persistent && facts.leased && !facts.actionPending && facts.canUpgrade()
          ? 'upgrade_persistent'
          : null;
      if (facts.actionPending) return 'pause_unresolved_action';
      if (!facts.leased || facts.expired() || facts.idle() || facts.state !== 'running')
        return 'pause_unneeded';
      return facts.persistent && facts.needed() ? 'refresh_tokens' : 'leave_running';
    case 'inventory':
      if (!facts.sameWorkspace || facts.known) return 'skip_known';
      return facts.homeRemoval ? 'skip_home_removal' : 'adopt_orphan';
  }
}

export function recoveryPermits(computer: {
  state?: unknown;
  orphan?: unknown;
  lease?: unknown;
  actionPending?: unknown;
  identityMismatch?: unknown;
}): { blocksAllocation: boolean; resumable: boolean } {
  return {
    blocksAllocation: computer.state === 'error' || !!computer.orphan,
    resumable:
      computer.state === 'paused' &&
      !computer.lease &&
      !computer.actionPending &&
      !computer.identityMismatch,
  };
}
