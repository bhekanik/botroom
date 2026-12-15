import { z } from '@/lib/zod-config';
import {
  int,
  list,
  maybe,
  num,
  optText,
  strings,
  text,
  type WorkspaceState,
  type Approval,
  type PolicyCard,
} from '@/data';
import type { AccessLevel, Boundary } from './copy';

export const trustKey = ['trust'] as const;

const level = z
  .unknown()
  .optional()
  .transform((v): AccessLevel => (v === 'full' || v === 'ask' ? v : 'off'));

const WorkerAccessSchema = z.looseObject({
  id: text,
  access: level,
  inventory: maybe(z.looseObject({ capabilities: strings })),
});
export type WorkerAccess = { level: AccessLevel; enabledLocally: boolean };
export function workerAccess(worker: unknown): WorkerAccess {
  const parsed = WorkerAccessSchema.safeParse(worker);
  if (!parsed.success) return { level: 'off', enabledLocally: false };
  return {
    level: parsed.data.access,
    enabledLocally: parsed.data.inventory?.capabilities.includes('exec:general') ?? false,
  };
}

const ExpiryChoice = z.enum(['30d', '90d', 'none']);
const OfferExpiry = { expiry: ExpiryChoice.optional(), expiries: z.array(ExpiryChoice).optional() };
export type ExpiryChoice = z.output<typeof ExpiryChoice>;
export type GrantScope = 'bot' | 'account';
const HOST =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ReadCapabilityOffer = z.object({
  sink: z.literal('net.read'),
  scope: z.object({
    hosts: z.array(z.string().regex(HOST)).min(1).max(3),
    methods: z.tuple([z.literal('GET'), z.literal('HEAD')]),
    pathPrefix: z.string().optional(),
    allowQuery: z.boolean().optional(),
    tools: z.array(z.string()).min(1).optional(),
  }),
  dataClass: z.enum(['private', 'public']),
  ...OfferExpiry,
});
const SendScope = z
  .object({
    recipients: z
      .array(z.string().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/))
      .min(1)
      .optional(),
    hosts: z
      .array(
        z
          .string()
          .regex(
            /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
          ),
      )
      .min(1)
      .max(3)
      .optional(),
    methods: z
      .array(z.enum(['POST', 'PUT', 'PATCH', 'DELETE', 'SEND']))
      .min(1)
      .optional(),
    pathPrefix: z.string().optional(),
    maxBytes: z.number().int().nonnegative().optional(),
  })
  .refine((scope) => !!scope.recipients || !!scope.hosts);
const SendCapabilityOffer = z.object({
  sink: z.literal('net.send'),
  scope: SendScope,
  dataClass: z.enum(['private', 'public']),
  ...OfferExpiry,
});
const CapabilityOffer = z.discriminatedUnion('sink', [ReadCapabilityOffer, SendCapabilityOffer]);
const BoundarySchema = z.enum(['approval-only', 'bot-computer', 'native', 'none']);
const CardLabels = z.looseObject({
  confidentiality: z.enum(['private', 'public']).catch('private'),
  sources: list(z.looseObject({ name: text })),
});

const ShellPayload = z.looseObject({
  kind: text,
  jobId: optText,
  intent: optText,
  input: z.looseObject({
    kind: text,
    command: text,
    cwd: optText,
    intent: optText,
    workerId: optText,
  }),
  computer: maybe(
    z.looseObject({
      id: text,
      name: text,
      access: level,
      boundary: BoundarySchema.optional().catch(() => undefined),
    }),
  ),
  review: maybe(z.looseObject({ reason: text, flagged: strings })),
  rememberRule: maybe(z.looseObject({ command: text })),
  capabilityOffer: CapabilityOffer.nullable().optional().catch(null),
  remembered: z.boolean().optional().catch(false),
  granted: z.boolean().optional().catch(false),
  grantedExpiresAt: z.number().nullable().optional().catch(undefined),
  capabilityIds: z.array(z.string()).optional().catch(undefined),
  live: z.boolean().optional().catch(undefined),
  revoked: z.boolean().optional().catch(false),
  labels: CardLabels.nullable().optional().catch(null),
});
export type ShellReview = {
  command: string;
  cwd: string | null;
  intent: string | null;
  computer: string;
  computerId: string | null;
  jobId: string | null;
  boundary: Boundary | null;
  reason: string;
  flagged: string[];
  rememberable: boolean;
  remembered: boolean;
  capabilityOffer: CapabilityOfferView | null;
  read: { names: string[]; private: boolean };
  granted: {
    expiresAt: number | null;
    capabilityIds: string[];
    live?: boolean;
    revoked?: boolean;
  } | null;
};
export type CapabilityOfferView = DistributiveOmit<
  z.output<typeof CapabilityOffer>,
  'expiry' | 'expiries'
> & { expiry: ExpiryChoice | null; expiries: ExpiryChoice[] };
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
function offerView(offer: z.output<typeof CapabilityOffer>): CapabilityOfferView {
  const expiries = offer.expiries?.length
    ? [...new Set(offer.expiries)]
    : offer.expiry
      ? [offer.expiry]
      : [];
  const expiry =
    offer.expiry && expiries.includes(offer.expiry) ? offer.expiry : (expiries[0] ?? null);
  return { ...offer, expiry, expiries };
}
export function shellReview(card: PolicyCard): ShellReview | null {
  const parsed = ShellPayload.safeParse(card.payload);
  if (!parsed.success || parsed.data.kind !== 'job' || parsed.data.input.kind !== 'shell')
    return null;
  const {
    input,
    computer,
    review,
    rememberRule,
    remembered,
    capabilityOffer,
    granted,
    grantedExpiresAt,
    capabilityIds,
    live,
    revoked,
    intent,
    jobId,
    labels,
  } = parsed.data;
  return {
    command: input.command,
    cwd: input.cwd,
    intent: input.intent ?? intent,
    computer: computer?.name || 'your computer',
    computerId: computer?.id || input.workerId || null,
    jobId,
    boundary: computer?.boundary ?? null,
    reason: review?.reason ?? '',
    flagged: review?.flagged ?? [],
    rememberable: !!rememberRule,
    remembered: remembered === true,
    capabilityOffer: capabilityOffer ? offerView(capabilityOffer) : null,
    read: {
      names: (labels?.sources ?? []).map((source) => source.name).filter(Boolean),
      private: labels?.confidentiality === 'private',
    },
    granted:
      granted === true
        ? {
            expiresAt: typeof grantedExpiresAt === 'number' ? grantedExpiresAt : null,
            capabilityIds: capabilityIds ?? [],
            ...(typeof live === 'boolean' ? { live } : {}),
            ...(revoked === true ? { revoked: true } : {}),
          }
        : null,
  };
}

const BlockedPayload = z.looseObject({
  blocked: z.looseObject({ crossing: z.string().trim().min(1).max(300) }),
});
export function blockedCrossing(card: PolicyCard): string | null {
  if (card.status === 'pending') return null;
  return BlockedPayload.safeParse(card.payload).data?.blocked.crossing ?? null;
}

export type ExpiryOptions = { expiry: ExpiryChoice; expiries: ExpiryChoice[] };
export function addExpiries(
  sink: 'net.read' | 'net.send',
  _dataClass: 'private' | 'public',
): ExpiryOptions {
  if (sink === 'net.send') return { expiry: '30d', expiries: ['30d', '90d', 'none'] };
  return {
    expiry: '90d',
    expiries: ['30d', '90d', 'none'],
  };
}

const ToolPayload = z.looseObject({
  kind: text,
  tool: text,
  args: z.record(z.string(), z.unknown()).optional().catch(undefined),
  review: maybe(
    z.looseObject({
      reason: text,
      destination: z
        .union([z.string(), z.array(z.string())])
        .nullable()
        .optional()
        .catch(null),
      words: z.string().optional().catch(undefined),
      title: z.string().max(300).optional().catch(undefined),
      grant: z.string().max(120).optional().catch(undefined),
      write: z.boolean().optional().catch(false),
    }),
  ),
  capabilityOffer: CapabilityOffer.nullable().optional().catch(null),
  granted: z.boolean().optional().catch(false),
  grantedExpiresAt: z.number().nullable().optional().catch(undefined),
  capabilityIds: z.array(z.string()).optional().catch(undefined),
  live: z.boolean().optional().catch(undefined),
  revoked: z.boolean().optional().catch(false),
  labels: CardLabels.nullable().optional().catch(null),
  grantOnly: z.boolean().optional().catch(false),
  outcome: z.enum(['done', 'failed', 'needs_review']).optional().catch(undefined),
});
export type ToolReview = {
  tool: string;
  args: Record<string, unknown>;
  reason: string;
  destination: string | null;
  words: string | null;
  title: string | null;
  grant: string | null;
  capabilityOffer: CapabilityOfferView | null;
  read: { names: string[]; private: boolean };
  granted: {
    expiresAt: number | null;
    capabilityIds: string[];
    live?: boolean;
    revoked?: boolean;
  } | null;
  grantOnly: boolean;
  write: boolean;
  outcome: 'done' | 'failed' | 'needs_review' | null;
};
export function toolReview(card: PolicyCard): ToolReview | null {
  const parsed = ToolPayload.safeParse(card.payload);
  if (!parsed.success || parsed.data.kind !== 'tool' || !parsed.data.tool) return null;
  const {
    tool,
    args,
    review,
    capabilityOffer,
    granted,
    grantedExpiresAt,
    capabilityIds,
    live,
    revoked,
    labels,
    grantOnly,
    outcome,
  } = parsed.data;
  const destination = review?.destination;
  return {
    tool,
    args: args ?? {},
    reason: review?.reason ?? '',
    destination: Array.isArray(destination) ? destination.join(', ') || null : destination || null,
    words: review?.words || null,
    title: review?.title || null,
    grant: review?.grant || null,
    capabilityOffer: capabilityOffer ? offerView(capabilityOffer) : null,
    read: {
      names: (labels?.sources ?? []).map((source) => source.name).filter(Boolean),
      private: labels?.confidentiality === 'private',
    },
    granted:
      granted === true
        ? {
            expiresAt: typeof grantedExpiresAt === 'number' ? grantedExpiresAt : null,
            capabilityIds: capabilityIds ?? [],
            ...(typeof live === 'boolean' ? { live } : {}),
            ...(revoked === true ? { revoked: true } : {}),
          }
        : null,
    grantOnly: grantOnly === true,
    write: review?.write === true,
    outcome: outcome ?? null,
  };
}

const NativeReviewSchema = z.looseObject({
  review: maybe(
    z.looseObject({
      decision: text,
      reason: text,
      flagged: strings,
      command: optText,
      level: text,
    }),
  ),
});
export function nativeReview(approval: Approval) {
  return NativeReviewSchema.safeParse(approval).data?.review ?? null;
}

const AuditRow = z.looseObject({
  id: int,
  created: num,
  event: text,
  workerName: optText,
  botId: optText,
  chatId: optText,
  jobId: optText,
  command: optText,
  decision: text,
  reason: text,
  exitCode: num,
  actor: text,
});
export type AuditRow = z.output<typeof AuditRow>;
const AuditState = z.looseObject({ computerAudit: list(AuditRow) });
export function computerAudit(state: WorkspaceState): AuditRow[] {
  return AuditState.safeParse(state).data?.computerAudit ?? [];
}

const AutoReviewState = z.looseObject({
  policy: maybe(
    z.looseObject({
      autoReview: z
        .unknown()
        .optional()
        .transform((v) => v !== false),
      revision: int,
    }),
  ),
});
export function autoReview(state: WorkspaceState): { enabled: boolean; revision: number } | null {
  const policy = AutoReviewState.safeParse(state).data?.policy;
  return policy ? { enabled: policy.autoReview, revision: policy.revision } : null;
}
