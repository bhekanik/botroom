import {
  SessionList,
  SessionRevoked,
  TokenCreate,
  TokenCreated,
  TokenList,
  TokenRevoked,
} from '../../contracts/index.ts';
import { NoBody } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';

export type AccountDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  list: (principal: Principal) => unknown[];
  create: (principal: Principal, input: Record<string, unknown>) => unknown;
  revoke: (principal: Principal, id: string) => boolean;
  sessionAge: (principal: Principal) => number | null;
  freshMs: number;
  sessions: (principal: Principal) => unknown[];
  endSession: (principal: Principal, id: string) => Promise<boolean>;
};

export function createAccountApplication(deps: AccountDependencies) {
  async function session(principal: Principal, what: string): Promise<void> {
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
  }
  return {
    async listTokens(principal: Principal) {
      await session(principal, 'list tokens');
      let tokens: unknown[];
      try {
        tokens = deps.list(principal);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return TokenList.parse({ tokens });
    },
    async createToken(principal: Principal, input: unknown) {
      const change = parseInput(TokenCreate, input, '{name, scopes, bots, days} (or hours)');
      await session(principal, 'make a token');
      const age = deps.sessionAge(principal);
      if (age === null || age >= deps.freshMs)
        throw new ApplicationFailure('operation_denied', 'Sign in again to create a token.');
      let created: unknown;
      try {
        created = deps.create(principal, change);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return TokenCreated.parse(created);
    },
    async revokeToken(principal: Principal, id: string, input: unknown) {
      parseInput(NoBody, input, '{}');
      await session(principal, 'revoke a token');
      let revoked: boolean;
      try {
        revoked = deps.revoke(principal, id);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return TokenRevoked.parse({ revoked });
    },
    async listSessions(principal: Principal) {
      await session(principal, 'list signed-in devices');
      let sessions: unknown[];
      try {
        sessions = deps.sessions(principal);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return SessionList.parse({ sessions });
    },
    async revokeSession(principal: Principal, id: string, input: unknown) {
      parseInput(NoBody, input, '{}');
      await session(principal, 'sign out a device');
      if (id === principal.context)
        throw new ApplicationFailure('invalid_input', 'Use Sign out to sign out this device.');
      let revoked: boolean;
      try {
        revoked = await deps.endSession(principal, id);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return SessionRevoked.parse({ revoked });
    },
  };
}
export type AccountApplication = ReturnType<typeof createAccountApplication>;
