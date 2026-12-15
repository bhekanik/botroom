import { createAccountApplication } from './account.ts';
import type { AccountDependencies } from './account.ts';
import type { Access } from '../access/index.ts';
import {
  ApplicationFailure,
  TOKEN_FRESH_MS,
  TokenInputError,
  sessionLabel,
} from '../access/index.ts';

type AccountAccess = Pick<
  Access,
  'listTokens' | 'createToken' | 'revokeToken' | 'listSessions' | 'revokeSession'
>;

export function createAccountApplications({
  access,
  assertPrincipal,
  pushContexts,
}: {
  access: AccountAccess;
  assertPrincipal: AccountDependencies['assertPrincipal'];
  pushContexts: (account: string) => string[];
}) {
  return createAccountApplication({
    assertPrincipal,
    list: (principal) => access.listTokens(principal.accountId),
    create: (principal, input) => {
      try {
        return access.createToken(principal.accountId, input, principal.account);
      } catch (error) {
        if (error instanceof TokenInputError)
          throw new ApplicationFailure('invalid_input', error.message);
        throw error;
      }
    },
    revoke: (principal, id) => access.revokeToken(principal.accountId, id),
    sessionAge: (principal) =>
      principal.sessionStartedAt === undefined ? null : Date.now() - principal.sessionStartedAt,
    freshMs: TOKEN_FRESH_MS,
    sessions: (principal) => {
      const push = new Set(pushContexts(principal.account));
      return access.listSessions(principal.accountId).map((row) => ({
        id: row.id,
        current: row.id === principal.context,
        label: sessionLabel(row.userAgent),
        createdAt: row.createdAt,
        lastActiveAt: row.lastActiveAt,
        push: push.has(row.id),
      }));
    },
    endSession: (principal, id) => access.revokeSession(principal.accountId, id),
  });
}
