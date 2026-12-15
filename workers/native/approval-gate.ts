import { APPROVAL_LIMIT, identifier, object } from './records.ts';
import type {
  Engine,
  NativeEventSink,
  PhaseOf,
  RequestApproval,
  TransitionRule,
} from './records.ts';

type ApprovalRequestDraft = {
  engine?: unknown;
  kind?: unknown;
  nativeRequestId?: unknown;
  sessionId?: unknown;
  details?: unknown;
};
export type ApprovalReply = (allow: boolean) => void;
type PendingApproval = { current: () => boolean; sessionId: string };
type ApprovalGateOptions = {
  requestApproval: RequestApproval;
  onEvent: NativeEventSink;
  active: () => boolean;
  cancel: (reason: string) => void;
  session: () => unknown;
};
export type ApprovalGate = ReturnType<typeof approvalGate>;

export const approvalGateTransitions = Object.freeze({
  request: Object.freeze({ from: Object.freeze(['open'] as const) }),
  answer: Object.freeze({ from: Object.freeze(['open'] as const) }),
  reject: Object.freeze({ from: Object.freeze(['open'] as const), to: 'rejected' }),
  deny: Object.freeze({ from: Object.freeze(['open'] as const), to: 'rejected' }),
  close: Object.freeze({ from: Object.freeze(['open', 'rejected'] as const), to: 'closed' }),
});
export type ApprovalGateEvent = keyof typeof approvalGateTransitions;
export type ApprovalGatePhase = PhaseOf<typeof approvalGateTransitions>;
const decideApprovalGate = (event: ApprovalGateEvent, phase: ApprovalGatePhase) =>
  (
    approvalGateTransitions as Readonly<
      Record<ApprovalGateEvent, TransitionRule<ApprovalGatePhase>>
    >
  )[event]?.from.includes(phase)
    ? 'applied'
    : 'ignored';

export function approvalGate(
  engine: Engine,
  { requestApproval, onEvent, active, cancel, session }: ApprovalGateOptions,
) {
  const seen = new Set<unknown>();
  const pending = new Map<unknown, PendingApproval>();
  let phase: ApprovalGatePhase = 'open';
  let reason: string | null = null;
  let denials = 0;
  const takes: (event: ApprovalGateEvent) => boolean = (event) =>
    decideApprovalGate(event, phase) === 'applied';
  function end(event: 'reject' | 'deny', why: string, reply: ApprovalReply, notify: () => void) {
    if (!takes(event) || !active()) return;
    reason = why;
    phase = approvalGateTransitions[event].to;
    pending.clear();
    reply(false);
    cancel(reason);
    notify();
  }
  function reject(message: string, reply: ApprovalReply = () => {}) {
    if (!takes('reject') || !active()) return;
    denials++;
    end('reject', 'approval_unsupported', reply, () =>
      onEvent('approval_unsupported', { engine, message }),
    );
  }
  return {
    reject,
    get reason() {
      return reason;
    },
    get denials() {
      return denials;
    },
    get waiting() {
      return pending.size > 0;
    },
    close() {
      if (takes('close')) phase = approvalGateTransitions.close.to;
      pending.clear();
    },
    checkContext() {
      if ([...pending.values()].some((token) => !token.current())) {
        reject('Native approval context changed while waiting; resubmit the task for review.');
      }
    },
    request(
      request: ApprovalRequestDraft,
      reply: ApprovalReply,
      current: () => boolean = () => true,
    ) {
      if (!takes('request') || !active()) return;
      if (
        !identifier(request.nativeRequestId) ||
        typeof request.sessionId !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(request.sessionId) ||
        !object(request.details)
      ) {
        return reject(
          'Native approval lacks a valid request/session identity; update the CLI and retry.',
          reply,
        );
      }
      if (request.sessionId !== session()) {
        return reject(
          'Native approval names a different session than this task; resubmit the task for review.',
          reply,
        );
      }
      if (seen.has(request.nativeRequestId) || seen.size >= 128) {
        return reject(
          'Native approval ID was reused or the task exceeded 128 approvals; start a new task.',
          reply,
        );
      }
      const encoded = JSON.stringify(request);
      if (Buffer.byteLength(encoded) > APPROVAL_LIMIT) {
        return reject(
          'Exact native approval exceeds 16 KiB; split the command or file changes into smaller tasks.',
          reply,
        );
      }
      seen.add(request.nativeRequestId);
      const token = { current, sessionId: request.sessionId };
      pending.set(request.nativeRequestId, token);
      const mine = () =>
        pending.get(request.nativeRequestId) === token && takes('answer') && active();
      void Promise.resolve()
        .then(() => {
          if (!mine()) return;
          return requestApproval(JSON.parse(encoded));
        })
        .then((decision) => {
          if (!mine()) return;
          if (token.sessionId !== session())
            return reject(
              'Native approval session changed while waiting; resubmit the task for review.',
              reply,
            );
          if (!current())
            return reject(
              'Native approval context changed while waiting; resubmit the task for review.',
              reply,
            );
          if (typeof decision !== 'boolean')
            return reject(
              'Owner approval callback must resolve to true or false; retry after fixing the worker.',
              reply,
            );
          pending.delete(request.nativeRequestId);
          if (decision) reply(true);
          else {
            denials++;
            end('deny', 'approval_denied', reply, () =>
              onEvent('approval_denied', { engine, nativeRequestId: request.nativeRequestId }),
            );
          }
        })
        .catch(() => {
          if (pending.get(request.nativeRequestId) === token && active()) {
            reject('Owner approval callback failed; retry after reconnecting the worker.', reply);
          }
        });
    },
  };
}
