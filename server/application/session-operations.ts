import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';

type Out<R> = { parse: (value: unknown) => R };
type In<T> = Parameters<typeof parseInput<T>>[0];

export function sessionOperations(assertPrincipal: (principal: Principal) => Promise<void>) {
  async function run<R>(principal: Principal, out: Out<R>, act: () => unknown): Promise<R> {
    await assertPrincipal(principal);
    let result: unknown;
    try {
      result = await act();
    } catch (error) {
      return runtimeFailure(error);
    }
    await assertPrincipal(principal);
    return out.parse(result);
  }
  return {
    run,
    write<T, R>(
      principal: Principal,
      what: string,
      shape: string,
      schema: In<T>,
      input: unknown,
      out: Out<R>,
      act: (change: T) => unknown,
    ): Promise<R> {
      const change = parseInput(schema, input, shape);
      sessionOnly(principal, what);
      return run(principal, out, () => act(change));
    },
    bare<R>(principal: Principal, what: string, out: Out<R>, act: () => unknown): Promise<R> {
      sessionOnly(principal, what);
      return run(principal, out, act);
    },
  };
}

export function sameSession(principal: Principal, context: string, what: string): void {
  if (context !== principal.context)
    throw new ApplicationFailure(
      'stale_cursor',
      `Account session changed. Refresh before ${what}.`,
    );
}
