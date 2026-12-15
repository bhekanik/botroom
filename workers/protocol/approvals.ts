import { createHash } from 'node:crypto';

export type Engine = 'codex' | 'claude';
export type ApprovalKind = 'command' | 'file_change' | 'tool';
export type ApprovalRequest = {
  engine?: unknown;
  kind?: unknown;
  nativeRequestId?: unknown;
  sessionId?: unknown;
  details?: unknown;
};
export type ApprovalContext = {
  jobId: string;
  generation: number;
  workspaceId: string;
  deadline: number;
  engine: unknown;
};
export type ApprovalPayload = {
  jobId: string;
  generation: number;
  workspaceId: string;
  deadline: number;
  engine: Engine;
  kind: ApprovalKind;
  nativeRequestId: string;
  sessionId: string;
  details: Record<string, unknown>;
};
export type FingerprintedApproval = { payload: ApprovalPayload; fingerprint: string };

export function canonical(value: unknown): string {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) !== undefined) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  }
  throw new Error('Approval payload must be JSON.');
}

export function approvalPayload(request: unknown, context: ApprovalContext): FingerprintedApproval;
export function approvalPayload<Request extends ApprovalRequest | null | undefined>(
  request: Request,
  { jobId, generation, workspaceId, deadline, engine }: ApprovalContext,
): FingerprintedApproval {
  if (
    !request ||
    request.engine !== engine ||
    !(['codex', 'claude'] as unknown[]).includes(engine) ||
    !(['command', 'file_change', 'tool'] as unknown[]).includes(request.kind) ||
    typeof request.nativeRequestId !== 'string' ||
    !request.nativeRequestId ||
    request.nativeRequestId.length > 200 ||
    typeof request.sessionId !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(request.sessionId) ||
    !request.details ||
    typeof request.details !== 'object' ||
    Array.isArray(request.details)
  ) {
    throw new Error('Invalid native approval request.');
  }
  const payload = {
    jobId,
    generation,
    workspaceId,
    deadline,
    engine,
    kind: request.kind,
    nativeRequestId: request.nativeRequestId,
    sessionId: request.sessionId,
    details: request.details,
  };
  const json = canonical(payload);
  if (Buffer.byteLength(json) > 16 * 1024)
    throw new Error('Native approval review exceeds 16 KiB; denied without truncation.');
  return {
    payload: JSON.parse(json) as ApprovalPayload,
    fingerprint: createHash('sha256').update(json).digest('hex'),
  };
}
