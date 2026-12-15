import { z } from './schema.ts';
import { GmailSendEdit } from './managed-connectors.ts';
import { ComputerActionRow } from './computers.ts';
import { StandingAction } from './schedules.ts';
import type {
  TrustRead as Trust,
  TrustComputers as Computers,
  CapabilityGranted as Granted,
  CapabilitiesLeft as Remaining,
  PolicySnapshot as Snapshot,
  PolicyTested as Tested,
  PolicyCardDecided as Decided,
  PolicyCardNarrowed as Narrowed,
  AccessGrantRevoked as Revoked,
} from '../generated/api-types.generated.ts';

const Id = z.string().min(1).max(200);
const Revision = z.number().int().nonnegative().safe();

export const CapabilityGrant = z.strictObject({
  botId: Id,
  sink: z.enum(['net.read', 'net.send']),
  scope: z.record(z.string(), z.unknown()),
  dataClass: z.enum(['private', 'public']),
  expiresAt: z.number().int().safe().nullable(),
  cardId: Id.optional(),
  fingerprint: Id.optional(),
});
const CapabilityScope = z.looseObject({
  hosts: z.array(z.string()).optional(),
  recipients: z.array(z.string()).optional(),
  methods: z.array(z.string()).optional(),
  pathPrefix: z.string().optional(),
  allowQuery: z.boolean().optional(),
  maxBytes: z.number().optional(),
  tools: z.array(z.string()).optional(),
  workItem: z.string().optional(),
  address: z.string().optional(),
});
export const Capability = z.looseObject({
  id: Id,
  account: z.string(),
  botId: z.string(),
  sink: z.enum(['net.read', 'net.send']),
  scope: CapabilityScope,
  dataClass: z.enum(['private', 'public']),
  createdAt: z.number(),
  expiresAt: z.number().nullable(),
  revokedAt: z.number().nullable(),
  createdBy: z.string(),
  lastUsedAt: z.number().nullable(),
  words: z.string().optional(),
});
export const CapabilityGranted = z.looseObject({ capability: Capability });
export const CapabilitiesLeft = z.looseObject({ capabilities: z.array(Capability) });

const Reads = z.looseObject({ reads: z.number().int(), lastAt: z.number().nullable() });
const Source = z.looseObject({
  kind: z.string(),
  id: z.string(),
  name: z.string(),
  at: z.number().nullable().optional(),
  url: z.string().optional(),
});
const TrustMetrics = z.looseObject({
  shown: z.number().int(),
  allowed: z.number().int(),
  denied: z.number().int(),
  granted: z.number().int(),
  expired: z.number().int(),
  approvalRate: z.number().nullable(),
  medianDecisionMs: z.number().nullable(),
  window: z.looseObject({ since: z.number(), until: z.number(), days: z.number() }),
  cardsPerMarkedReply: z.looseObject({
    cards: z.number().int(),
    markedReplies: z.number().int(),
    rate: z.number().nullable(),
    target: z.number(),
    untied: z.number().int(),
  }),
  approval: z.array(
    z.looseObject({
      kind: z.string(),
      allowed: z.number().int(),
      denied: z.number().int(),
      rate: z.number().nullable(),
    }),
  ),
  falsePositives: z.looseObject({
    count: z.number().int(),
    reversedDenials: z.number().int(),
    revokedGrants: z.number().int(),
    decided: z.number().int(),
    rate: z.number().nullable(),
    target: z.number(),
  }),
  dwell: z.looseObject({
    measured: z.number().int(),
    medianMs: z.number().nullable(),
    underFloor: z.number().int(),
    shareUnderFloor: z.number().nullable(),
    floorMs: z.number(),
    withoutDwell: z.number().int(),
  }),
  repeatAsks: z.looseObject({
    count: z.number().int(),
    shown: z.number().int(),
    cardIds: z.array(z.string()),
  }),
  unneededQuestions: z
    .looseObject({
      window: z.looseObject({ since: z.number(), until: z.number(), days: z.number() }),
      asked: z.number().int(),
      unneeded: z.number().int(),
      rate: z.number().nullable(),
    })
    .optional(),
  notes: z.array(z.string()),
});
export const TrustRead = z.looseObject({
  capabilities: z.array(Capability),
  audit: z.array(
    z.looseObject({
      id: z.number().int(),
      kind: z.enum(['command', 'egress']),
      createdAt: z.number(),
      botId: z.string(),
      botName: z.string(),
      text: z.string(),
      destination: z.string().nullable(),
      dataClass: z.string().nullable(),
      decision: z.string(),
      capabilityId: z.string().nullable(),
      jobId: z.string().nullable(),
      command: z.string().nullable(),
      sources: z.array(Source),
    }),
  ),
  status: z.array(
    z.looseObject({
      botId: z.string(),
      botName: z.string(),
      privateData: Reads,
      untrustedContent: Reads,
      egress: z.array(
        z.looseObject({
          id: z.string(),
          sink: z.string(),
          accountWide: z.boolean(),
          destination: z.string(),
          expiresAt: z.number().nullable(),
          words: z.string().optional(),
        }),
      ),
    }),
  ),
  metrics: TrustMetrics,
  standing: z.array(StandingAction).optional(),
  pageAudit: z.array(
    z.looseObject({
      id: z.number().int(),
      kind: z.literal('page'),
      createdAt: z.number(),
      botId: z.string(),
      pageId: z.string(),
      version: z.number().nullable(),
      event: z.string(),
      detail: z.string().nullable(),
      actor: z.string(),
    }),
  ),
  computerActions: z.array(ComputerActionRow).optional(),
});
export const TrustComputers = z.looseObject({
  computers: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      online: z.boolean(),
      boundaries: z.array(z.enum(['hard', 'approval-only', 'open'])),
      verifiedAt: z.number().int().nullable().optional(),
    }),
  ),
});

export const PolicyRuleSave = z.strictObject({
  rule: z.record(z.string(), z.unknown()),
  id: Id.optional(),
  expectedRevision: Revision,
});
export const PolicyRuleRevoke = z.strictObject({ expectedRevision: Revision });
export const PolicyAutoReview = z.strictObject({
  enabled: z.boolean(),
  expectedRevision: Revision,
});
const Rule = z.looseObject({
  scope: z.string(),
  action: z.string(),
  decision: z.string(),
  botId: z.string().optional(),
  workspaceId: z.string().optional(),
  path: z.string().optional(),
  pathPrefix: z.string().optional(),
  resource: z.string().optional(),
  hosts: z.array(z.string()).optional(),
  methods: z.array(z.string()).optional(),
  account: z.string().optional(),
  program: z.string().optional(),
  command: z.string().optional(),
  hostPath: z.string().optional(),
  exact: z.boolean().optional(),
});
export const PolicySnapshot = z.looseObject({
  revision: Revision,
  autoReview: z.boolean(),
  catalog: z.record(
    z.string(),
    z.looseObject({ default: z.string(), fields: z.array(z.string()) }),
  ),
  rules: z.array(z.looseObject({ id: Id, rule: Rule, created: z.number() })),
  audit: z.array(
    z.looseObject({
      id: z.number().int(),
      revision: Revision,
      event: z.string(),
      payload: z.string(),
      created: z.number(),
    }),
  ),
  savedRuleId: Id.optional(),
});
export const PolicyTest = z.strictObject({
  botId: Id,
  chatId: Id.optional(),
  effect: z.record(z.string(), z.unknown()),
});
export const PolicyTested = z.looseObject({
  decision: z.enum(['allow', 'ask', 'deny']),
  reason: z.string(),
  revision: Revision,
  ruleId: z.string().nullable().optional(),
});

export const PolicyCardDecision = z.strictObject({
  fingerprint: Id,
  decision: z.enum(['allow', 'deny']),
  remember: z.boolean().optional(),
  grant: z.boolean().optional(),
  expiry: z.enum(['30d', '90d', 'none']).optional(),
  scope: z.enum(['bot', 'account']).optional(),
  dwellMs: z.number().int().min(0).max(86_400_000).optional(),
  emailEdit: GmailSendEdit.optional(),
  goal: z
    .strictObject({
      endsInDays: z.number().int().min(1).max(366),
      spendLimitMicros: z.number().int().min(0).max(1_000_000_000),
    })
    .optional(),
});
export function parseGmailSendEdit(input: unknown) {
  const edit = GmailSendEdit.safeParse(input);
  return edit.success ? edit.data : null;
}
const Card = {
  id: Id,
  chatId: z.string(),
  requestKey: z.string(),
  fingerprint: z.string(),
  revision: Revision,
  payload: z.looseObject({ kind: z.string() }),
  status: z.string(),
  deadline: z.number(),
  created: z.number(),
};
export const PolicyCardDecided = z.looseObject(Card);
export const PolicyCardNarrow = z.strictObject({
  fingerprint: Id,
  workspaceId: Id,
  path: z.string().min(1).max(4096),
});
export const PolicyCardNarrowed = z.looseObject(Card);

export const AccessGrantRevoke = z.strictObject({
  botId: Id,
  workspaceId: Id,
  action: z.string().min(1).max(100),
  expectedRevision: Revision,
});
export const AccessGrantRevoked = z.looseObject({
  fileGrants: z.array(
    z.looseObject({
      workerId: z.string(),
      botId: z.string(),
      workspaceId: z.string(),
      action: z.string(),
    }),
  ),
  cloudBudget: z.looseObject({
    enabled: z.boolean(),
    limitMinutes: z.number(),
    configuredCeilingMinutes: z.number(),
    period: z.string(),
  }),
});

export function parseTrust(input: unknown): Trust {
  const result = TrustRead.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your trust settings. Try again.');
  return result.data;
}
export function parseTrustComputers(input: unknown): Computers {
  const result = TrustComputers.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your computer boundaries. Try again.');
  return result.data;
}
export function parseCapabilityGranted(input: unknown): Granted {
  const result = CapabilityGranted.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the capability. Check Trust before trying again.');
  return result.data;
}
export function parseCapabilitiesLeft(input: unknown): Remaining {
  const result = CapabilitiesLeft.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the revocation. Check Trust before trying again.');
  return result.data;
}
export function parsePolicySnapshot(input: unknown): Snapshot {
  const result = PolicySnapshot.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the rule change. Check Permissions before trying again.');
  return result.data;
}
export function parsePolicyTested(input: unknown): Tested {
  const result = PolicyTested.safeParse(input);
  if (!result.success) throw new Error('Couldn’t check the policy result. Try again.');
  return result.data;
}
export function parsePolicyCardDecided(input: unknown): Decided {
  const result = PolicyCardDecided.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the decision. Reload the request before trying again.');
  return result.data;
}
export function parsePolicyCardNarrowed(input: unknown): Narrowed {
  const result = PolicyCardNarrowed.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the narrower scope. Reload the request before trying again.');
  return result.data;
}
export function parseAccessGrantRevoked(input: unknown): Revoked {
  const result = AccessGrantRevoked.safeParse(input);
  if (!result.success)
    throw new Error(
      'Couldn’t confirm the file access change. Check Permissions before trying again.',
    );
  return result.data;
}
