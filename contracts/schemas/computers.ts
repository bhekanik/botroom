import { z } from './schema.ts';
import { OperationId } from './chat.ts';
import type {
  ComputerEnrollment as Enrollment,
  ComputerEnrollmentProgress as EnrollmentProgress,
  ComputerBoundaryChecked as BoundaryChecked,
  ComputerRevoked as Revoked,
  ComputerAccessChanged as AccessChanged,
  ComputerToolsChanged as ToolsChanged,
} from '../generated/api-types.generated.ts';
import type {
  JobAccepted as Accepted,
  JobCancelled as Cancelled,
  JobEvents as Events,
  NativeSessionResetDone as ResetDone,
} from '../generated/api-types.generated.ts';
import type {
  BotComputerAction as Action,
  BotComputerActed as Acted,
  BotComputerLease as Lease,
  BotComputerReleased as Released,
  BotComputerStopped as Stopped,
  BotComputerActions as Actions,
  BotComputerClearReceipt as ClearReceipt,
  PrivateRangeChanged as RangeChanged,
} from '../generated/api-types.generated.ts';
import type { BotComputerControl as Control } from '../generated/api-types.generated.ts';

const AccessLevel = z.enum(['full', 'ask', 'off']);
const RequestId = z.string().min(1).max(200);
export const NoBody = z.strictObject({});

export const ComputerEnroll = z.strictObject({
  capabilities: z.array(z.string()).max(100),
  botIds: z.array(z.string()).max(32),
  access: AccessLevel.optional(),
});
export const ComputerEnrollment = z.looseObject({
  id: z.string().min(1).optional(),
  code: z.string().min(1),
  expires: z.number().int(),
  access: AccessLevel,
  notice: z.string(),
  server: z.string().optional(),
});
export const ComputerEnrollmentStep = z.looseObject({
  id: z.enum(['code', 'helper', 'checks', 'connect', 'service']),
  status: z.enum(['running', 'done', 'failed']),
  detail: z.string().optional(),
  fix: z.string().optional(),
});
export const ComputerEnrollmentProgress = z.looseObject({
  id: z.string().min(1),
  expires: z.number().int(),
  steps: z.array(ComputerEnrollmentStep),
  workerId: z.string().min(1).nullable(),
});
export const ComputerBoundaryChecked = z.looseObject({
  directSocket: z.enum(['open', 'blocked', 'unknown']),
  checkedAt: z.number().int().positive(),
});
export const ComputerRevoked = z.looseObject({ revoked: z.literal(true) });
export const ComputerAccess = z.strictObject({ access: AccessLevel });
export const ComputerAccessChanged = z.looseObject({
  changed: z.boolean(),
  before: AccessLevel,
  after: AccessLevel,
});
export const ComputerTools = z.strictObject({
  tools: z.array(z.string()).max(100),
  expectedRevision: z.number().int().nonnegative().safe(),
});
export const ComputerToolsUndo = z.strictObject({ id: z.number().int().nonnegative().safe() });
export const ComputerToolsChanged = z.discriminatedUnion('changed', [
  z.looseObject({ changed: z.literal(false) }),
  z.looseObject({
    changed: z.literal(true),
    id: z.number().int().positive().safe(),
    before: z.array(z.string()),
    after: z.array(z.string()),
  }),
]);

export const JobSubmit = z.strictObject({
  requestId: RequestId,
  job: z.record(z.string(), z.unknown()),
});
export const JobAccepted = z.looseObject({ id: z.string().min(1), status: z.string() });
export const JobCancelled = z.looseObject({ id: z.string().min(1), status: z.string() });
export const JobEventsQuery = z.strictObject({
  after: z.coerce.number().int().nonnegative().safe().optional(),
});
export const JobEvent = z.looseObject({ id: z.number().int(), kind: z.string() });
export const JobEvents = z.object({ events: z.array(JobEvent) });

export const NativeSessionReset = z.strictObject({
  engine: z.enum(['codex', 'claude']),
  workspaceId: z.string().min(1).max(200),
  confirmed: z.literal(true),
});
export const NativeSessionResetDone = z.looseObject({ reset: z.literal(true), notice: z.string() });

export const BotComputerAcquire = z.strictObject({ requestId: RequestId });
export const BotComputerLease = z.discriminatedUnion('status', [
  z.looseObject({
    status: z.literal('leased'),
    jobId: z.string().min(1),
    computerId: z.string().min(1),
    providerId: z.string().min(1),
    checkpointId: z.string().min(1).nullable(),
    leaseId: z.string().min(1),
    rootId: z.string().min(1).nullable(),
    generation: z.number().int().positive().safe(),
    deadline: z.number().int().positive().safe(),
    reason: z.string().optional(),
  }),
  z.looseObject({
    status: z.literal('waiting_resource'),
    reason: z.string().min(1),
    jobId: z.string().min(1).optional(),
  }),
  z.looseObject({
    status: z.enum(['completed', 'failed', 'cancelled', 'needs_review']),
    jobId: z.string().min(1),
    reason: z.string().optional(),
  }),
]);
export const BotComputerAction = z.strictObject({
  jobId: z.string().min(1),
  action: z.record(z.string(), z.unknown()),
});
const Screenshot = z.looseObject({
  mimeType: z.literal('image/png'),
  data: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9+/=]+$/),
});
const ShellResult = z.looseObject({
  exitCode: z.number().int(),
  output: z.string(),
  truncatedAtBytes: z.number().int().positive().safe(),
});
const ActionAcknowledged = z.looseObject({ ok: z.literal(true) });
const BrowseOp = z.enum(['open', 'read', 'back', 'click', 'fill', 'locate', 'secret_fill']);
const BrowseResult = z.looseObject({
  ok: z.literal(true),
  op: z.enum(['open', 'back', 'click', 'fill', 'secret_fill']),
  url: z.string().nullable(),
  title: z.string().nullable(),
});
const BrowseRead = z.looseObject({
  ok: z.literal(true),
  op: z.literal('read'),
  url: z.string().nullable(),
  title: z.string().nullable(),
  text: z.string(),
  truncated: z.boolean(),
  links: z.array(z.string()).optional(),
});
const BrowseLocated = z.looseObject({
  ok: z.literal(true),
  op: z.literal('locate'),
  url: z.string().nullable(),
  title: z.string().nullable(),
  control: z.string().nullable(),
  fields: z.array(z.string()).nullable(),
});
const BrowseRefused = z.looseObject({
  ok: z.literal(false),
  op: BrowseOp,
  error: z.string().optional(),
  reason: z.string().optional(),
  url: z.string().optional(),
  filled: z.literal(false).optional(),
});
const PublicBrowserRefused = z.looseObject({
  ok: z.literal(false),
  error: z.literal('public_browser_unavailable'),
});
const SecretFillApproval = z.looseObject({
  ok: z.literal(false),
  op: z.literal('secret_fill'),
  filled: z.literal(false),
  status: z.literal('needs_owner_approval'),
  cardId: z.string().min(1),
  notice: z.string().min(1),
});
export const BotComputerActed = z.union([
  Screenshot,
  ShellResult,
  BrowseResult,
  BrowseRead,
  BrowseLocated,
  SecretFillApproval,
  BrowseRefused,
  PublicBrowserRefused,
  ActionAcknowledged,
]);
export const BotComputerRelease = z.strictObject({
  jobId: z.string().min(1),
  status: z.enum(['completed', 'cancelled']).optional(),
  attestation: z
    .strictObject({
      cloneSafe: z.literal(true),
      identityFree: z.literal(true),
      quiescent: z.literal(true),
      sensitive: z.literal(false),
    })
    .optional(),
});
export const BotComputerReleased = z.looseObject({
  computerId: z.string().min(1),
  state: z.string().min(1),
  retained: z.literal(true),
  paused: z.boolean(),
  checkpoint: z.looseObject({ id: z.string().min(1), state: z.string().min(1) }).nullable(),
  checkpointProblem: z.string().nullable(),
});
export const BotComputerStopped = z.looseObject({ stopped: z.number().int().nonnegative().safe() });
export const ComputerActionRow = z.looseObject({
  id: z.number().int().positive().safe(),
  at: z.number().int().nonnegative().safe(),
  endedAt: z.number().int().nonnegative().safe().nullable(),
  botId: z.string().nullable(),
  jobId: z.string().min(1),
  computerId: z.string().min(1),
  hostId: z.string().nullable(),
  profile: z.string().min(1),
  actor: z.string().min(1),
  op: z.string().min(1),
  host: z.string().nullable(),
  url: z.string().nullable(),
  target: z.string().nullable(),
  decision: z.enum(['allowed', 'asked', 'denied', 'waited']),
  reason: z.string().nullable(),
  outcome: z.enum(['ok', 'failed', 'unavailable', 'unknown']),
  revision: z.number().int().nonnegative().safe(),
});
export const BotComputerActionsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const BotComputerActions = z.object({ actions: z.array(ComputerActionRow) });
export const BotComputerTakeover = z.strictObject({
  jobId: z.string().min(1),
  note: z.string().max(500).optional(),
});
export const BotComputerHandback = z.strictObject({
  jobId: z.string().min(1),
  note: z.string().max(500).optional(),
  resume: z.boolean().optional(),
});
export const BotComputerDismissTakeover = z.strictObject({ jobId: z.string().min(1) });
export const BotComputerTakeoverDismissed = z.looseObject({
  ok: z.literal(true),
  dismissed: z.boolean(),
});
export const BotComputerControl = z.looseObject({
  controller: z.string().regex(/^(bot|person:.+)$/),
  revision: z.number().int().nonnegative().safe(),
});
export const BotComputerClear = z.strictObject({
  operationId: OperationId,
  confirmed: z.literal(true),
});
export const BotComputerClearReceipt = z.object({
  operationId: OperationId,
  botId: z.string().min(1),
  status: z.enum(['clearing', 'cleared']),
  pendingHosts: z.number().int().nonnegative().safe(),
  message: z.string().min(1),
});
export const PrivateRangeSet = z.union([
  z.strictObject({
    cidr: z.string().min(1),
    reason: z.string().min(1),
    expiresAt: z.number().int().positive().safe(),
  }),
  z.strictObject({ remove: z.literal(true) }),
]);
export const PrivateRangeChanged = z.looseObject({
  privateRange: z
    .object({
      cidr: z.string().min(1),
      reason: z.string().min(1),
      expiresAt: z.number().int().positive().safe(),
    })
    .nullable(),
});

export function parseComputerEnrollment(input: unknown): Enrollment {
  const result = ComputerEnrollment.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the pairing code.');
  return result.data;
}
export function parseComputerEnrollmentProgress(input: unknown): EnrollmentProgress {
  const result = ComputerEnrollmentProgress.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the setup progress.');
  return result.data;
}
export function parseComputerBoundaryChecked(input: unknown): BoundaryChecked {
  const result = ComputerBoundaryChecked.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the boundary check.');
  return result.data;
}
export function parseComputerRevoked(input: unknown): Revoked {
  const result = ComputerRevoked.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the computer revocation. Refresh before trying again.');
  return result.data;
}
export function parseComputerAccessChanged(input: unknown): AccessChanged {
  const result = ComputerAccessChanged.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the computer access change.');
  return result.data;
}
export function parseComputerToolsChanged(input: unknown): ToolsChanged {
  const result = ComputerToolsChanged.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the computer tools change.');
  return result.data;
}

export function parseJobAccepted(input: unknown): Accepted {
  const result = JobAccepted.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the computer job. Refresh before trying again.');
  return result.data;
}
export function parseJobCancelled(input: unknown): Cancelled {
  const result = JobCancelled.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the job cancellation. Refresh to check its status.');
  return result.data;
}
export function parseJobEvents(input: unknown): Events {
  const result = JobEvents.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load job progress. Try again.');
  return result.data;
}
export function parseNativeSessionResetDone(input: unknown): ResetDone {
  const result = NativeSessionResetDone.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the session reset. Refresh before trying again.');
  return result.data;
}

export function parseBotComputerLease(input: unknown): Lease {
  const result = BotComputerLease.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the computer lease. Refresh before trying again.');
  return result.data;
}
export function parseBotComputerActed(input: unknown, request: Action): Acted {
  const fail = () =>
    new Error('Couldn’t confirm the computer action. Check its result before trying again.');
  const action = request.action;
  let schema: z.ZodType<Acted>;
  if (input && typeof input === 'object' && 'ok' in input && input.ok === false) {
    if ('status' in input) schema = SecretFillApproval;
    else schema = 'op' in input ? BrowseRefused : PublicBrowserRefused;
  } else {
    switch (action.type) {
      case 'screenshot':
        schema = Screenshot;
        break;
      case 'shell':
        schema = ShellResult;
        break;
      case 'click':
      case 'type':
      case 'press':
      case 'scroll':
        schema = ActionAcknowledged;
        break;
      case 'browse':
        schema =
          action.op === 'read' ? BrowseRead : action.op === 'locate' ? BrowseLocated : BrowseResult;
        break;
      default:
        throw fail();
    }
  }
  const result = schema.safeParse(input);
  if (!result.success) throw fail();
  if ('op' in result.data && (action.type !== 'browse' || result.data.op !== action.op))
    throw fail();
  return result.data;
}
export function parseBotComputerReleased(input: unknown): Released {
  const result = BotComputerReleased.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the computer pause. Refresh to check its status.');
  return result.data;
}
export function parseBotComputerStopped(input: unknown): Stopped {
  const result = BotComputerStopped.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the computer stop. Refresh to check its status.');
  return result.data;
}
export function parseBotComputerActions(input: unknown): Actions {
  const result = BotComputerActions.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load what this bot did on its computer.');
  return result.data;
}
export function parseBotComputerControl(input: unknown): Control {
  const result = BotComputerControl.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm who has control of the computer. Refresh to check.');
  return result.data;
}
export function parseBotComputerTakeoverDismissed(input: unknown) {
  const result = BotComputerTakeoverDismissed.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the prompt was dismissed. Refresh to check.');
  return result.data;
}
export function parseBotComputerClearReceipt(input: unknown): ClearReceipt {
  const result = BotComputerClearReceipt.safeParse(input);
  if (!result.success)
    throw new Error(
      'Could not confirm whether the computer files were cleared. Check again with the same command.',
    );
  return result.data;
}
export function parsePrivateRangeChanged(input: unknown): RangeChanged {
  const result = PrivateRangeChanged.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the private range change. Refresh before trying again.');
  return result.data;
}
