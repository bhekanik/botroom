import { accountChanged, changesSession } from './account-epoch';
import {
  parseOperationReceipt,
  parseApprovalDecisionReceipt,
  parseApprovalRecheckReceipt,
  parseRunStopReceipt,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  ApprovalDecision as ApprovalDecisionInput,
  ApprovalDecisionReceipt as ApprovalDecisionReceiptValue,
  ErrorEnvelope,
  MessageTarget,
} from '../../../contracts/generated/api-types.generated.ts';
import type { SendFate } from '@/data/composer-files';

type AdmissionOutcome = NonNullable<ErrorEnvelope['error']['outcome']>;

export class ApiError extends Error {
  readonly status: number | null;
  readonly network: boolean;
  readonly code: string | null;
  readonly outcome: AdmissionOutcome | null;
  constructor(
    message: string,
    {
      status = null,
      network = false,
      code = null,
      outcome = null,
    }: {
      status?: number | null;
      network?: boolean;
      code?: string | null;
      outcome?: AdmissionOutcome | null;
    } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.network = network;
    this.code = code;
    this.outcome = outcome;
  }
}

let unauthorized: () => void = () => {};
export function onUnauthorized(handler: () => void) {
  unauthorized = handler;
}

export type PostBodies = {};

export type {
  ClientPolicyRule as PolicyRuleInput,
  ClientPolicyEffect as PolicyEffect,
  ClientScheduleSpec as ScheduleSpecBody,
  ClientJob as JobBody,
  ClientComputerAction as CloudActionBody,
} from '../../../contracts/generated/api-types.generated.ts';
export type SkillFileBody = NonNullable<
  import('../../../contracts/generated/api-types.generated.ts').UserSkillCreate['files']
>[number];

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  return readJson<T>(response);
}

export async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => undefined)) as unknown;
  if (data === undefined)
    throw new ApiError(
      response.ok ? 'Botroom sent an unreadable response.' : `Request failed (${response.status}).`,
      { status: response.status },
    );
  if (!response.ok) {
    if (response.status === 401) unauthorized();
    const record =
      data && typeof data === 'object' ? (data as { error?: unknown; code?: unknown }) : {};
    throw new ApiError(typeof record.error === 'string' ? record.error : 'Request failed.', {
      status: response.status,
      code: typeof record.code === 'string' ? record.code : null,
    });
  }
  return data as T;
}

export function get<T = unknown>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>(path, { method: 'GET', signal: signal ?? null });
}

export function post<P extends keyof PostBodies, T = unknown>(
  path: P,
  body: PostBodies[P],
): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function accessRequest<T = unknown>(
  path: string,
  input?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      path,
      input === undefined
        ? { method: 'GET', headers: extraHeaders }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...extraHeaders },
            body: JSON.stringify(input),
          },
    );
  } catch {
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  if (!response.ok) {
    const result: unknown = await response.json().catch(() => ({}));
    const r = (result ?? {}) as { message?: unknown; error?: unknown };
    const message =
      typeof r.message === 'string'
        ? r.message
        : typeof r.error === 'string'
          ? r.error
          : r.error &&
              typeof r.error === 'object' &&
              'message' in r.error &&
              typeof r.error.message === 'string'
            ? r.error.message
            : 'Could not sign in. Try again.';
    throw new ApiError(message, { status: response.status });
  }
  if (input !== undefined && changesSession(path)) accountChanged();
  return (await response.json().catch(() => ({}))) as T;
}

export function newRequestId(): string {
  return crypto.randomUUID();
}

export function v1Failure(status: number, body: unknown): ApiError {
  if (status === 401) unauthorized();
  const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
  const record =
    error && typeof error === 'object'
      ? (error as { message?: unknown; code?: unknown; reason?: unknown; outcome?: unknown })
      : {};
  const code =
    typeof record.reason === 'string'
      ? record.reason
      : typeof record.code === 'string'
        ? record.code
        : null;
  const outcome =
    record.outcome === 'not_accepted' ||
    record.outcome === 'accepted' ||
    record.outcome === 'unknown'
      ? record.outcome
      : null;
  return new ApiError(typeof record.message === 'string' ? record.message : 'Request failed.', {
    status,
    code,
    outcome,
  });
}

export type V1Envelope<T> = {
  data: T;
  meta: { requestId: string; contractVersion: string; epoch?: string; cursor?: string };
};

function detectClientSurface(): 'mobile-web' | 'desktop-web' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return 'desktop-web';
  return window.matchMedia('(max-width: 768px)').matches ||
    window.matchMedia('(pointer: coarse)').matches
    ? 'mobile-web'
    : 'desktop-web';
}

export async function postV1<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Botroom-Surface': detectClientSurface(),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  if (!response.ok) throw v1Failure(response.status, await response.json().catch(() => undefined));
  const data: unknown = await response.json().catch(() => undefined);
  return (data as V1Envelope<T>).data;
}

export async function getV1<T>(
  path: string,
  signal?: AbortSignal,
  { prefetch = false }: { prefetch?: boolean } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'GET',
      signal: signal ?? null,
      ...(prefetch ? { headers: { 'botroom-prefetch': '1' } } : {}),
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  if (!response.ok) throw v1Failure(response.status, await response.json().catch(() => undefined));
  if (prefetch && response.status === 204) throw new ApiError('Chat not found.', { status: 404 });
  const data: unknown = await response.json().catch(() => undefined);
  if (data === undefined)
    throw new ApiError('Botroom sent an unreadable response.', { status: response.status });
  return (data as V1Envelope<T>).data;
}

export async function sendMessage(input: {
  chatId: string;
  content: string;
  requestId: string;
  attachmentIds?: string[];
  replyTo?: MessageTarget;
}): Promise<void> {
  const receipt = parseOperationReceipt(
    await postV1(`/api/v1/chats/${encodeURIComponent(input.chatId)}/messages`, {
      operationId: input.requestId,
      text: input.content,
      attachmentIds: input.attachmentIds ?? [],
      replyTo: input.replyTo,
    }),
  );
  if (receipt.operationId !== input.requestId.toLowerCase() || receipt.chatId !== input.chatId)
    throw new Error('Could not confirm your message. Reload to check before sending again.');
}

export async function sendFate(operationId: string): Promise<SendFate> {
  try {
    const receipt = parseOperationReceipt(
      await getV1(`/api/v1/operations/${encodeURIComponent(operationId)}`),
    );
    return receipt.operationId === operationId.toLowerCase() ? 'landed' : 'unknown';
  } catch (error) {
    return error instanceof ApiError && error.status === 404 ? 'not_landed' : 'unknown';
  }
}

export async function decideApproval(input: {
  id: string;
  fingerprint: string;
  decision: 'allow' | 'deny';
  operationId?: string;
  dwellMs?: number;
  expectedRevision?: number;
}): Promise<ApprovalDecisionReceiptValue> {
  const body: ApprovalDecisionInput = {
    operationId: input.operationId ?? newRequestId(),
    fingerprint: input.fingerprint,
    decision: input.decision,
  };
  if (input.dwellMs !== undefined) body.dwellMs = input.dwellMs;
  if (input.expectedRevision !== undefined) body.expectedRevision = input.expectedRevision;
  const receipt = parseApprovalDecisionReceipt(
    await postV1(`/api/v1/approvals/${encodeURIComponent(input.id)}/decision`, body),
  );
  if (
    receipt.operationId !== body.operationId ||
    receipt.approvalId !== input.id ||
    receipt.decision !== input.decision ||
    receipt.status !== (input.decision === 'allow' ? 'approved' : 'denied')
  )
    throw new Error('The decision is not confirmed. Refresh before deciding again.');
  return receipt;
}

export async function recheckApproval(input: {
  id: string;
  fingerprint: string;
  expectedRevision: number;
  operationId: string;
}) {
  const { id, ...body } = input;
  const receipt = parseApprovalRecheckReceipt(
    await postV1(`/api/v1/approvals/${encodeURIComponent(id)}/recheck`, body),
  );
  if (
    receipt.approvalId !== id ||
    receipt.operationId !== input.operationId ||
    receipt.approval.fingerprint !== input.fingerprint ||
    !['checked', 'held', 'denied'].includes(receipt.status) ||
    receipt.approval.updated <= input.expectedRevision ||
    (receipt.status === 'checked' &&
      (receipt.approval.status !== 'pending' ||
        receipt.approval.checkError !== null ||
        !receipt.approval.review?.context))
  ) {
    throw new Error("Not run. Botroom couldn't check this action.");
  }
  return receipt;
}

export async function stopRun(input: {
  runId: string;
  operationId?: string;
  expectedRevision?: number;
}) {
  const operationId = input.operationId ?? newRequestId();
  const receipt = parseRunStopReceipt(
    await postV1(`/api/v1/runs/${encodeURIComponent(input.runId)}/stop`, {
      operationId,
      expectedRevision: input.expectedRevision,
    }),
  );
  if (
    receipt.operationId !== operationId.toLowerCase() ||
    receipt.runId !== input.runId ||
    receipt.status === 'unknown'
  )
    throw new Error('Could not confirm Stop. Check the current run before trying again.');
  return receipt;
}

export function errorMessage(error: unknown, fallback = 'That didn’t work. Try again.'): string {
  return error instanceof Error && error.message
    ? error.message
    : typeof error === 'string' && error
      ? error
      : fallback;
}
