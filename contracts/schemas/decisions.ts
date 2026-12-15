import { z } from './schema.ts';
import { OperationId } from './chat.ts';
import type * as Output from '../generated/api-types.generated.ts';

export const ApprovalDecision = z.strictObject({
  operationId: OperationId,
  expectedRevision: z.number().int().nonnegative().safe().optional(),
  fingerprint: z.string().min(1).max(200),
  decision: z.enum(['allow', 'deny']),
  dwellMs: z.number().int().min(0).max(86_400_000).optional(),
});
export type ApprovalDecisionInput = z.infer<typeof ApprovalDecision>;

export const ApprovalRecheck = z.strictObject({
  operationId: OperationId,
  fingerprint: z.string().min(1).max(200),
  expectedRevision: z.number().int().nonnegative().safe(),
});
export type ApprovalRecheckInput = z.infer<typeof ApprovalRecheck>;

export const NativeApprovalPayload = z.object({
  jobId: z.string(),
  generation: z.number().int(),
  workspaceId: z.string(),
  deadline: z.number(),
  engine: z.enum(['codex', 'claude']),
  kind: z.enum(['command', 'file_change', 'tool']),
  nativeRequestId: z.string(),
  sessionId: z.string(),
  details: z.record(z.string(), z.unknown()),
});
export const NativeApprovalReview = z.object({
  decision: z.enum(['allow', 'ask', 'deny']),
  reason: z.string(),
  flagged: z.array(z.string()),
  command: z.string().nullable(),
  level: z.enum(['off', 'ask', 'full']),
  ruleId: z.string().nullable(),
  computer: z.object({ boundary: z.literal('native') }),
  context: z.string().optional(),
  capabilityId: z.string().optional(),
  ownerDecisionRequired: z.boolean().optional(),
});
export const ApprovalView = z.object({
  id: z.string(),
  jobId: z.string(),
  generation: z.string(),
  workerId: z.string(),
  fingerprint: z.string(),
  status: z.string(),
  decision: z.string().nullable(),
  payload: NativeApprovalPayload,
  review: NativeApprovalReview.nullable(),
  checkError: z.enum(['native_check_required', 'native_check_failed']).nullable(),
  created: z.number(),
  updated: z.number(),
  released: z.boolean().default(false),
});
export const ApprovalRecheckReceipt = z.object({
  operationId: OperationId,
  operation: z.literal('approval.recheck'),
  approvalId: z.string(),
  status: z.enum(['pending', 'checked', 'held', 'denied', 'unknown']),
  approval: ApprovalView,
});
export type ApprovalRecheckReceiptValue = z.infer<typeof ApprovalRecheckReceipt>;

export const RunStop = z.strictObject({
  operationId: OperationId,
  expectedRevision: z.number().int().nonnegative().safe().optional(),
});
export type RunStopInput = z.infer<typeof RunStop>;

export const ApprovalDecisionReceipt = z.object({
  operationId: OperationId,
  operation: z.literal('approval.decide'),
  approvalId: z.string().min(1),
  decision: z.enum(['allow', 'deny']),
  status: z.enum(['pending', 'approved', 'denied', 'invalidated', 'unknown']),
  generation: z.string().optional(),
});
export type ApprovalDecisionReceiptValue = z.infer<typeof ApprovalDecisionReceipt>;

export const RunStopReceipt = z.object({
  operationId: OperationId,
  operation: z.literal('run.stop'),
  runId: z.string().min(1),
  status: z.enum(['pending', 'cancellation_requested', 'already_terminal', 'unknown']),
  runStatus: z.string().optional(),
});
export type RunStopReceiptValue = z.infer<typeof RunStopReceipt>;

export const DecisionReceipt = z.union([
  ApprovalDecisionReceipt,
  ApprovalRecheckReceipt,
  RunStopReceipt,
]);
export type DecisionReceiptValue = z.infer<typeof DecisionReceipt>;

export function parseApprovalDecisionReceipt(input: unknown): Output.ApprovalDecisionReceipt {
  const result = ApprovalDecisionReceipt.safeParse(input);
  if (!result.success)
    throw new Error('The decision is not confirmed. Refresh before deciding again.');
  return result.data;
}

export function parseApprovalRecheckReceipt(input: unknown): Output.ApprovalRecheckReceipt {
  const result = ApprovalRecheckReceipt.safeParse(input);
  if (!result.success) throw new Error("Not run. Botroom couldn't check this action.");
  return result.data;
}

export function parseRunStopReceipt(input: unknown): Output.RunStopReceipt {
  const result = RunStopReceipt.safeParse(input);
  if (!result.success)
    throw new Error('Could not confirm Stop. Check the current run before trying again.');
  return result.data;
}
