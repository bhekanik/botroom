import {
  CredentialRequestAnswer,
  CredentialRequestAnswered,
  SecretAdd,
  SecretReplace,
  SecretUpdate,
  VaultRead,
} from '../../contracts/index.ts';
import { NoBody } from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly, sessionWrite } from './refusals.ts';

export type VaultDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  view: (principal: Principal) => unknown;
  add: (principal: Principal, input: z.infer<typeof SecretAdd>) => void;
  update: (principal: Principal, name: string, input: z.infer<typeof SecretUpdate>) => void;
  replace: (principal: Principal, name: string, values: Record<string, string>) => void;
  remove: (principal: Principal, name: string) => boolean;
  answerRequest: (
    principal: Principal,
    input: z.infer<typeof CredentialRequestAnswer> & { id: string },
  ) => unknown;
  setSharing: (service: string, enabled: boolean) => unknown;
  ownBots: (principal: Principal, botIds: readonly string[]) => void;
  seeRequest: (principal: Principal, requestId: string) => void;
  ownerOnly: (principal: Principal, what: string) => void;
  effect: (action: string) => void;
};

const BAD_BODY = {
  add: '{name, label, purpose?, fields?, use?, botIds?, allBots?, values}',
  update: '{botIds?, allBots?, use?} or {starling}',
  replace: '{values}',
  remove: '{}',
  answer: '{chatId, fingerprint, actionId, action, values?}',
  sharing: '{service, enabled}',
};

export function createVaultApplication(deps: VaultDependencies) {
  const write: <I, O>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<I>>[0],
    input: unknown,
    out: { parse: (value: unknown) => O },
    check: (change: I) => void,
    run: (change: I) => unknown,
  ) => Promise<O> = (principal, ...rest) => sessionWrite(deps.assertPrincipal, principal, ...rest);
  return {
    async readVault(principal: Principal) {
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'read the vault');
      let view: unknown;
      try {
        view = deps.view(principal);
      } catch (error) {
        return runtimeFailure(error);
      }
      await deps.assertPrincipal(principal);
      return VaultRead.parse(view);
    },
    addSecret: (principal: Principal, input: unknown) =>
      write(
        principal,
        'add a secret',
        BAD_BODY.add,
        SecretAdd,
        input,
        VaultRead,
        (change) => {
          if (change.connector) deps.ownerOnly(principal, 'connect Starling');
          deps.ownBots(principal, change.botIds ?? []);
          deps.effect('account');
        },
        (change) => {
          deps.add(principal, change);
          return deps.view(principal);
        },
      ),
    updateSecret: (principal: Principal, name: string, input: unknown) =>
      write(
        principal,
        'change a secret',
        BAD_BODY.update,
        SecretUpdate,
        input,
        VaultRead,
        (change) => {
          if (change.starling) {
            deps.ownerOnly(principal, 'change Starling access');
            if (change.starling.action === 'approve')
              deps.ownBots(principal, [change.starling.botId]);
            deps.effect(change.starling.action === 'approve' ? 'account' : 'authority_reduction');
            return;
          }
          deps.ownBots(principal, change.botIds ?? []);
          deps.effect('account');
        },
        (change) => {
          deps.update(principal, name, change);
          return deps.view(principal);
        },
      ),
    replaceSecret: (principal: Principal, name: string, input: unknown) =>
      write(
        principal,
        'replace a secret',
        BAD_BODY.replace,
        SecretReplace,
        input,
        VaultRead,
        () => deps.effect('account'),
        (change) => {
          deps.replace(principal, name, change.values);
          return deps.view(principal);
        },
      ),
    deleteSecret: (principal: Principal, name: string, input: unknown) =>
      write(
        principal,
        'delete a secret',
        BAD_BODY.remove,
        NoBody,
        input,
        VaultRead,
        () => deps.effect('authority_reduction'),
        () => {
          if (!deps.remove(principal, name))
            throw Object.assign(new Error('Secret not found.'), { status: 404 });
          return deps.view(principal);
        },
      ),
    answerCredentialRequest: (principal: Principal, requestId: string, input: unknown) =>
      write(
        principal,
        'answer a request for a secret',
        BAD_BODY.answer,
        CredentialRequestAnswer,
        input,
        CredentialRequestAnswered,
        () => {
          deps.seeRequest(principal, requestId);
          deps.effect('account');
        },
        (change) => deps.answerRequest(principal, { id: requestId, ...change }),
      ),
  };
}
export type VaultApplication = ReturnType<typeof createVaultApplication>;
