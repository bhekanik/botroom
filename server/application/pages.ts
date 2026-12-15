import {
  PageChange,
  PageExpiry,
  PageFromCard,
  PageKeep,
  PageList,
  PageOne,
  PageSettings,
  PageVisibility,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { sameSession, sessionOperations } from './session-operations.ts';

export type PageDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  list: (principal: Principal, botId: string | undefined) => unknown;
  visibility: (principal: Principal, pageId: string, visibility: string) => unknown;
  keep: (principal: Principal, pageId: string, keep: boolean) => unknown;
  remove: (principal: Principal, pageId: string) => Promise<unknown>;
  fromCard: (principal: Principal, chatId: string, callId: string) => Promise<unknown>;
  expiry: (principal: Principal) => unknown;
  setExpiry: (principal: Principal, days: number) => unknown;
};

export function createPageApplication(deps: PageDependencies) {
  const { write, bare } = sessionOperations(deps.assertPrincipal);
  const change = <T extends { context: string }>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof write<T, unknown>>[3],
    input: unknown,
    act: (body: T) => unknown,
  ) =>
    write<T, { page: unknown }>(principal, what, shape, schema, input, PageOne, (body) => {
      sameSession(principal, body.context, 'changing a page');
      return act(body);
    });
  return {
    listPages: (principal: Principal, botId: string | undefined) =>
      bare(principal, 'list pages', PageList, () => deps.list(principal, botId)),
    setPageVisibility: (principal: Principal, pageId: string, input: unknown) =>
      change<{ context: string; visibility: string }>(
        principal,
        'change who may open a page',
        '{context, visibility}',
        PageVisibility,
        input,
        (body) => deps.visibility(principal, pageId, body.visibility),
      ),
    keepPage: (principal: Principal, pageId: string, input: unknown) =>
      change<{ context: string; keep: boolean }>(
        principal,
        'keep a page',
        '{context, keep}',
        PageKeep,
        input,
        (body) => deps.keep(principal, pageId, body.keep),
      ),
    deletePage: (principal: Principal, pageId: string, input: unknown) =>
      change<{ context: string }>(principal, 'delete a page', '{context}', PageChange, input, () =>
        deps.remove(principal, pageId),
      ),
    publishPageFromCard: (principal: Principal, chatId: string, input: unknown) =>
      change<{ context: string; callId: string }>(
        principal,
        'make a page',
        '{context, callId}',
        PageFromCard,
        input,
        (body) => deps.fromCard(principal, chatId, body.callId),
      ),
    readPageSettings: (principal: Principal) =>
      bare(principal, 'read the page settings', PageSettings, () => deps.expiry(principal)),
    setPageExpiry: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change when pages expire',
        '{context, expiryDays}',
        PageExpiry,
        input,
        PageSettings,
        (body) => {
          sameSession(principal, body.context, 'changing a page');
          return deps.setExpiry(principal, body.expiryDays);
        },
      ),
  };
}
export type PageApplication = ReturnType<typeof createPageApplication>;
