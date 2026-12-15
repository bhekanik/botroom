import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalGate } from '../../workers/native.ts';
import type { NativeApprovalRequest, NativeEventType } from '../../workers/native.ts';

type WithResolvers = PromiseConstructor & {
  withResolvers<T>(): {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(reason?: unknown): void;
  };
};

const SESSION = 'session-1';
const request = (id = 'req-1', extra = {}) => ({
  engine: 'claude',
  kind: 'tool',
  nativeRequestId: id,
  sessionId: SESSION,
  details: { toolName: 'Bash' },
  ...extra,
});

function fixture({
  session = SESSION,
  answer = (): Promise<unknown> => Promise.resolve(true),
}: { session?: string; answer?: (details: NativeApprovalRequest) => Promise<unknown> } = {}) {
  const bound = { session };
  const log: {
    asked: NativeApprovalRequest[];
    events: [NativeEventType, Record<string, unknown>][];
    cancelled: string[];
    replies: boolean[];
  } = { asked: [], events: [], cancelled: [], replies: [] };
  const state = { active: true };
  const gate = approvalGate('claude', {
    requestApproval: (details) => {
      log.asked.push(details);
      return answer(details);
    },
    onEvent: (type, payload) => log.events.push([type, payload]),
    active: () => state.active,
    cancel: (reason) => log.cancelled.push(reason),
    session: () => bound.session,
  });
  const reply = (allow: boolean) => log.replies.push(allow);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { gate, log, state, reply, settle, bound };
}

test('an allow is refused when the context moved and no stream event rechecked it first', async () => {
  const late = (Promise as WithResolvers).withResolvers<unknown>();
  const f = fixture({ answer: () => late.promise });
  let current = true;
  f.gate.request(request(), f.reply, () => current);
  await f.settle();
  current = false;
  late.resolve(true);
  await f.settle();
  assert.deepEqual(f.log.replies, [false]);
  assert.equal(f.gate.reason, 'approval_unsupported');
});

test('an answer that arrives after the session moved is dropped', async () => {
  const late = (Promise as WithResolvers).withResolvers<unknown>();
  const moved = fixture({ answer: () => late.promise });
  moved.gate.request(request(), moved.reply);
  await moved.settle();
  moved.bound.session = 'session-2';
  late.resolve(true);
  await moved.settle();
  assert.equal(moved.gate.reason, 'approval_unsupported');
  assert.deepEqual(moved.log.replies, [false], 'the allow never reaches the other session');
});
