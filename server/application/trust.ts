import {
  AccessGrantRevoke,
  AccessGrantRevoked,
  CapabilityGrant,
  CapabilityGranted,
  CapabilitiesLeft,
  PolicyAutoReview,
  PolicyCardDecided,
  PolicyCardDecision,
  PolicyCardNarrow,
  PolicyCardNarrowed,
  PolicyRuleRevoke,
  PolicyRuleSave,
  PolicySnapshot,
  PolicyTest,
  PolicyTested,
  TrustComputers,
  TrustRead,
} from '../../contracts/index.ts';
import { NoBody } from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { runtimeFailure, sessionOnly, sessionWrite, parseInput } from './refusals.ts';

export type TrustDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  readTrust: (principal: Principal) => unknown;
  readComputers: (principal: Principal) => unknown;
  grantCapability: (principal: Principal, input: z.infer<typeof CapabilityGrant>) => unknown;
  revokeCapability: (principal: Principal, id: string) => unknown;
  saveRule: (
    principal: Principal,
    input: { rule: Record<string, unknown>; id?: string; expectedRevision: number },
  ) => unknown;
  revokeRule: (principal: Principal, input: { id: string; expectedRevision: number }) => unknown;
  setAutoReview: (
    principal: Principal,
    input: { enabled: boolean; expectedRevision: number },
  ) => unknown;
  testEffect: (
    principal: Principal,
    input: { botId: string; chatId?: string; effect: Record<string, unknown> },
  ) => unknown;
  decideCard: (principal: Principal, input: Record<string, unknown>) => unknown;
  narrowCard: (
    principal: Principal,
    input: { id: string; fingerprint: string; workspaceId: string; path: string },
  ) => unknown;
  revokeAccessGrant: (
    principal: Principal,
    input: {
      workerId: string;
      botId: string;
      workspaceId: string;
      action: string;
      expectedRevision: number;
    },
  ) => unknown;
  mayGrant: (principal: Principal, botId: string) => void;
  mayRevokeCapability: (principal: Principal, id: string) => void;
  mayChangeRule: (
    principal: Principal,
    change: { rule?: Record<string, unknown>; ruleId?: string },
  ) => void;
  ownerOnly: (principal: Principal, what: string) => void;
  mayDecideCard: (
    principal: Principal,
    id: string,
    input: { decision: string; remember?: boolean },
  ) => void;
  mayNarrowCard: (principal: Principal, id: string) => void;
  ownsComputer: (principal: Principal, workerId: string) => void;
  seeBot: (principal: Principal, botId: string) => void;
  seeChat: (principal: Principal, chatId: string) => void;
  effect: (action: string, scope: { chatId?: string; botId?: string }) => void;
};

const BAD_BODY = {
  grant: '{botId, sink, scope, dataClass, expiresAt, cardId?, fingerprint?}',
  revoke: '{}',
  save: '{rule, id?, expectedRevision}',
  ruleRevoke: '{expectedRevision}',
  autoReview: '{enabled, expectedRevision}',
  test: '{botId, chatId?, effect}',
  decide: '{fingerprint, decision, remember?, grant?, expiry?, scope?, dwellMs?, emailEdit?}',
  narrow: '{fingerprint, workspaceId, path}',
  grantRevoke: '{botId, workspaceId, action, expectedRevision}',
};

export function createTrustApplication(deps: TrustDependencies) {
  const write: <I, O>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<I>>[0],
    input: unknown,
    out: { parse: (value: unknown) => O },
    check: (change: I) => void,
    run: (change: I) => unknown,
  ) => Promise<O> = (principal, ...rest) => sessionWrite(deps.assertPrincipal, principal, ...rest);
  async function read<O>(
    principal: Principal,
    what: string,
    out: { parse: (value: unknown) => O },
    run: () => unknown,
  ): Promise<O> {
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    let result: unknown;
    try {
      result = run();
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  return {
    readTrust: (principal: Principal) =>
      read(principal, 'read what the account has granted', TrustRead, () =>
        deps.readTrust(principal),
      ),
    readTrustComputers: (principal: Principal) =>
      read(principal, 'read the boundaries of the account’s computers', TrustComputers, () =>
        deps.readComputers(principal),
      ),
    grantCapability: (principal: Principal, input: unknown) =>
      write(
        principal,
        'grant a capability',
        BAD_BODY.grant,
        CapabilityGrant,
        input,
        CapabilityGranted,
        (change) => {
          deps.mayGrant(principal, change.botId);
          deps.effect('authority_increase', { botId: change.botId });
        },
        (change) => ({ capability: deps.grantCapability(principal, change) }),
      ),
    revokeCapability: (principal: Principal, id: string, input: unknown) =>
      write(
        principal,
        'revoke a capability',
        BAD_BODY.revoke,
        NoBody,
        input,
        CapabilitiesLeft,
        () => {
          deps.mayRevokeCapability(principal, id);
          deps.effect('authority_reduction', {});
        },
        () => deps.revokeCapability(principal, id),
      ),
    saveRule: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change a rule',
        BAD_BODY.save,
        PolicyRuleSave,
        input,
        PolicySnapshot,
        (change) => {
          deps.mayChangeRule(principal, {
            rule: change.rule,
            ...(change.id === undefined ? {} : { ruleId: change.id }),
          });
          deps.effect('human_decision', {});
        },
        (change) => deps.saveRule(principal, change),
      ),
    revokeRule: (principal: Principal, ruleId: string, input: unknown) =>
      write(
        principal,
        'change a rule',
        BAD_BODY.ruleRevoke,
        PolicyRuleRevoke,
        input,
        PolicySnapshot,
        () => {
          deps.mayChangeRule(principal, { ruleId });
          deps.effect('authority_reduction', {});
        },
        (change) => deps.revokeRule(principal, { id: ruleId, ...change }),
      ),
    setAutoReview: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change auto-review',
        BAD_BODY.autoReview,
        PolicyAutoReview,
        input,
        PolicySnapshot,
        () => {
          deps.ownerOnly(principal, 'change auto-review');
          deps.effect('human_decision', {});
        },
        (change) => deps.setAutoReview(principal, change),
      ),
    testEffect: (principal: Principal, input: unknown) =>
      write(
        principal,
        'test a rule',
        BAD_BODY.test,
        PolicyTest,
        input,
        PolicyTested,
        (change) => {
          deps.seeBot(principal, change.botId);
          if (change.chatId !== undefined) deps.seeChat(principal, change.chatId);
          deps.effect('inspect', {
            botId: change.botId,
            ...(change.chatId === undefined ? {} : { chatId: change.chatId }),
          });
        },
        (change) => deps.testEffect(principal, change),
      ),
    decideCard: (principal: Principal, cardId: string, input: unknown) =>
      write(
        principal,
        'decide a card',
        BAD_BODY.decide,
        PolicyCardDecision,
        input,
        PolicyCardDecided,
        (change) => {
          deps.mayDecideCard(principal, cardId, change);
          deps.effect('human_decision', {});
        },
        (change) => deps.decideCard(principal, { id: cardId, ...change }),
      ),
    narrowCard: (principal: Principal, cardId: string, input: unknown) =>
      write(
        principal,
        'narrow what a card allows',
        BAD_BODY.narrow,
        PolicyCardNarrow,
        input,
        PolicyCardNarrowed,
        () => {
          deps.mayNarrowCard(principal, cardId);
          deps.effect('authority_reduction', {});
        },
        (change) => deps.narrowCard(principal, { id: cardId, ...change }),
      ),
    revokeAccessGrant: (principal: Principal, workerId: string, input: unknown) =>
      write(
        principal,
        'take back a computer’s file access',
        BAD_BODY.grantRevoke,
        AccessGrantRevoke,
        input,
        AccessGrantRevoked,
        (change) => {
          deps.ownsComputer(principal, workerId);
          deps.seeBot(principal, change.botId);
          deps.effect('authority_reduction', {});
        },
        (change) => deps.revokeAccessGrant(principal, { workerId, ...change }),
      ),
  };
}
export type TrustApplication = ReturnType<typeof createTrustApplication>;
