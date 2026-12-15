import {
  PushKeyRead,
  PushSubscribe,
  PushSubscribed,
  PushTest,
  PushTested,
  PushUnsubscribe,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';

export type PushDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  publicKey: () => string;
  subscribe: (
    principal: Principal,
    input: {
      endpoint: string;
      keys: { p256dh: string; auth: string };
      renew?: true;
      previousEndpoint?: string;
    },
    userAgent: string,
  ) => unknown;
  unsubscribe: (principal: Principal, endpoint: string) => unknown;
  test: (principal: Principal, endpoint: string) => Promise<unknown>;
};

const BAD_BODY: Record<string, string> = {
  subscribe: 'Send {endpoint, keys: {p256dh, auth}}.',
  unsubscribe: 'Send {endpoint}.',
  test: 'Send {endpoint}.',
};

function failure(error: unknown): never {
  if (error instanceof ApplicationFailure) throw error;
  const status = (error as { status?: unknown })?.status;
  const message =
    error instanceof Error && error.message ? error.message : 'Botroom could not do that.';
  if (typeof status === 'number') {
    throw new ApplicationFailure(
      status === 404 ? 'not_found' : status === 503 ? 'unavailable' : 'invalid_input',
      message,
    );
  }
  throw error;
}

export function createPushApplication(deps: PushDependencies) {
  async function session(principal: Principal) {
    await deps.assertPrincipal(principal);
    if (principal.token)
      throw new ApplicationFailure(
        'operation_denied',
        'A token cannot change notifications. Do it in the app.',
      );
  }
  const parse = <T>(
    schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
    input: unknown,
    key: string,
  ): T => {
    const result = schema.safeParse(input);
    if (!result.success)
      throw new ApplicationFailure('invalid_input', BAD_BODY[key] ?? 'Unsupported request.');
    return result.data;
  };

  return {
    async readPush(principal: Principal) {
      await session(principal);
      try {
        return PushKeyRead.parse({ publicKey: deps.publicKey() });
      } catch (error) {
        return failure(error);
      }
    },
    async subscribePush(principal: Principal, input: unknown, userAgent: string) {
      const change = parse(PushSubscribe, input, 'subscribe');
      await session(principal);
      try {
        return PushSubscribed.parse(deps.subscribe(principal, change, userAgent));
      } catch (error) {
        return failure(error);
      }
    },
    async unsubscribePush(principal: Principal, input: unknown) {
      const change = parse(PushUnsubscribe, input, 'unsubscribe');
      await session(principal);
      try {
        return PushSubscribed.parse(deps.unsubscribe(principal, change.endpoint));
      } catch (error) {
        return failure(error);
      }
    },
    async testPush(principal: Principal, input: unknown) {
      const change = parse(PushTest, input, 'test');
      await session(principal);
      let result: unknown;
      try {
        result = await deps.test(principal, change.endpoint);
      } catch (error) {
        return failure(error);
      }
      await deps.assertPrincipal(principal);
      return PushTested.parse(result);
    },
  };
}
export type PushApplication = ReturnType<typeof createPushApplication>;
