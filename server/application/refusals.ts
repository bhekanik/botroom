import type { Principal } from '../access/index.ts';
import { ApplicationFailure, UserRefusal } from '../access/index.ts';

export function sessionOnly(principal: Principal, what: string): void {
  if (principal.token)
    throw new ApplicationFailure('operation_denied', `A token cannot ${what}. Do it in the app.`);
}

export function wholeAccountRead(principal: Principal, what: string): void {
  const token = principal.token;
  if (token && (token.bots !== null || !token.scopes.includes('read')))
    throw new ApplicationFailure('operation_denied', `A token for named bots cannot read ${what}.`);
}

export function runtimeFailure(error: unknown): never {
  if (error instanceof ApplicationFailure) throw error;
  const status = (error as { status?: number })?.status;
  const apiCode = (error as { apiCode?: unknown })?.apiCode;
  const reason =
    typeof apiCode === 'string' && /^[a-z_]{1,40}$/.test(apiCode) ? apiCode : undefined;
  const message =
    error instanceof Error && error.message ? error.message : 'Botroom could not do that.';
  const fail = (code: ApplicationFailure['code']) =>
    new ApplicationFailure(code, message, 'not_accepted', reason);
  if (status === 404) throw fail('not_found');
  if (status === 403) throw fail('operation_denied');
  if (status === 409) throw fail('idempotency_conflict');
  if (error instanceof UserRefusal || status === 400) throw fail('invalid_input');
  if (
    error instanceof Error &&
    error.name === 'Error' &&
    (error as { code?: unknown }).code === undefined
  )
    throw fail('invalid_input');
  throw error;
}

export function parseInput<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  input: unknown,
  shape: string,
): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApplicationFailure('invalid_input', `Send ${shape}.`);
  return result.data;
}

export async function sessionWrite<I, O>(
  assertPrincipal: (principal: Principal) => Promise<void>,
  principal: Principal,
  what: string,
  shape: string,
  schema: Parameters<typeof parseInput<I>>[0],
  input: unknown,
  out: { parse: (value: unknown) => O },
  check: (change: I) => void,
  run: (change: I) => unknown,
): Promise<O> {
  const change = parseInput(schema, input, shape);
  await assertPrincipal(principal);
  sessionOnly(principal, what);
  check(change);
  let result: unknown;
  try {
    result = await run(change);
  } catch (error) {
    return runtimeFailure(error);
  }
  await assertPrincipal(principal);
  return out.parse(result);
}
