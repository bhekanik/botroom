import type { z } from 'zod';
import { ConstraintDecided, ConstraintDecision } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { sessionWrite } from './refusals.ts';

export type ConstraintDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  seeChat: (principal: Principal, chatId: string) => void;
  decide: (
    principal: Principal,
    change: z.infer<typeof ConstraintDecision> & { id: string },
  ) => { constraint: { id: string; status: string }; accepted: boolean };
};

export function createConstraintApplication(deps: ConstraintDependencies) {
  return {
    decideConstraintProposal: (principal: Principal, proposalId: string, input: unknown) =>
      sessionWrite(
        deps.assertPrincipal,
        principal,
        'keep or drop a proposed rule',
        '{chatId, keep}',
        ConstraintDecision,
        input,
        ConstraintDecided,
        (change) => deps.seeChat(principal, change.chatId),
        (change) => {
          const { constraint, accepted } = deps.decide(principal, { id: proposalId, ...change });
          return { id: constraint.id, status: constraint.status, kept: accepted };
        },
      ),
  };
}
export type ConstraintApplication = ReturnType<typeof createConstraintApplication>;
