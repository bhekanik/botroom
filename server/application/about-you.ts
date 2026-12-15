import {
  AboutYou,
  AboutYouAdd,
  AboutYouEntry,
  AboutYouExport,
  AboutYouRevision,
  AboutYouSetting,
  AboutYouUpdate,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly, wholeAccountRead } from './refusals.ts';

export type AboutYouDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  view: (principal: Principal) => unknown;
  exportMarkdown: (principal: Principal) => string;
  add: (principal: Principal, input: unknown) => unknown;
  update: (principal: Principal, input: unknown) => unknown;
  remove: (principal: Principal, input: unknown) => unknown;
  restore: (principal: Principal, input: unknown) => unknown;
  forget: (principal: Principal, input: unknown) => unknown;
  setEnabled: (principal: Principal, input: unknown) => unknown;
};

export function createAboutYouApplication(deps: AboutYouDependencies) {
  async function write<T>(
    principal: Principal,
    shape: string,
    schema: Parameters<typeof parseInput<T>>[0],
    input: unknown,
    run: (change: T) => unknown,
    out: { parse: (value: unknown) => unknown },
  ) {
    const change = parseInput(schema, input, shape);
    await deps.assertPrincipal(principal);
    sessionOnly(principal, 'change About you');
    let result: unknown;
    try {
      result = run(change);
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  return {
    async readAboutYou(principal: Principal) {
      await deps.assertPrincipal(principal);
      wholeAccountRead(principal, 'About you');
      const view = deps.view(principal);
      await deps.assertPrincipal(principal);
      return AboutYou.parse(view);
    },
    async exportAboutYou(principal: Principal) {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'download a copy of About you');
      return AboutYouExport.parse({ markdown: deps.exportMarkdown(principal) });
    },
    addAboutYou: (principal: Principal, input: unknown) =>
      write(
        principal,
        '{text, category?, actionId?}',
        AboutYouAdd,
        input,
        (change) => deps.add(principal, change),
        AboutYouEntry,
      ),
    updateAboutYou: (principal: Principal, entryId: string, input: unknown) =>
      write(
        principal,
        '{expectedRevision, text?, category?, pinned?, actionId?}',
        AboutYouUpdate,
        input,
        (change) => deps.update(principal, { id: entryId, ...change }),
        AboutYouEntry,
      ),
    removeAboutYou: (principal: Principal, entryId: string, input: unknown) =>
      write(
        principal,
        '{expectedRevision}',
        AboutYouRevision,
        input,
        (change) => deps.remove(principal, { id: entryId, ...change }),
        AboutYouEntry,
      ),
    restoreAboutYou: (principal: Principal, entryId: string, input: unknown) =>
      write(
        principal,
        '{expectedRevision}',
        AboutYouRevision,
        input,
        (change) => deps.restore(principal, { id: entryId, ...change }),
        AboutYouEntry,
      ),
    forgetAboutYou: (principal: Principal, entryId: string, input: unknown) =>
      write(
        principal,
        '{expectedRevision}',
        AboutYouRevision,
        input,
        (change) => deps.forget(principal, { id: entryId, ...change }),
        AboutYouEntry,
      ),
    setAboutYouEnabled: (principal: Principal, input: unknown) =>
      write(
        principal,
        '{enabled}',
        AboutYouSetting,
        input,
        (change) => deps.setEnabled(principal, change),
        AboutYou,
      ),
  };
}
export type AboutYouApplication = ReturnType<typeof createAboutYouApplication>;
