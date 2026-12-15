import { envelope } from '../../contracts/index.ts';

import { trust } from '../../contracts/index.ts';
import { vault } from '../../contracts/index.ts';
import { account as accountContract } from '../../contracts/index.ts';

import { pathParameter, operationBuilder } from './openapi-operation.ts';
export const TRUST_OUTPUTS = {
  Capability: trust.Capability,
  CapabilityGranted: trust.CapabilityGranted,
  CapabilitiesLeft: trust.CapabilitiesLeft,
  TrustRead: trust.TrustRead,
  TrustComputers: trust.TrustComputers,
  PolicySnapshot: trust.PolicySnapshot,
  PolicyTested: trust.PolicyTested,
  PolicyCardDecided: trust.PolicyCardDecided,
  PolicyCardNarrowed: trust.PolicyCardNarrowed,
  AccessGrantRevoked: trust.AccessGrantRevoked,
  VaultRead: vault.VaultRead,
  CredentialRequestAnswered: vault.CredentialRequestAnswered,
  Token: accountContract.Token,
  TokenCreated: accountContract.TokenCreated,
  TokenList: accountContract.TokenList,
  TokenRevoked: accountContract.TokenRevoked,
  SessionSummary: accountContract.SessionSummary,
  SessionList: accountContract.SessionList,
  SessionRevoked: accountContract.SessionRevoked,
};
export const TRUST_INPUTS = {
  CapabilityGrant: trust.CapabilityGrant,
  PolicyRuleSave: trust.PolicyRuleSave,
  PolicyRuleRevoke: trust.PolicyRuleRevoke,
  PolicyAutoReview: trust.PolicyAutoReview,
  PolicyTest: trust.PolicyTest,
  PolicyCardDecision: trust.PolicyCardDecision,
  PolicyCardNarrow: trust.PolicyCardNarrow,
  AccessGrantRevoke: trust.AccessGrantRevoke,
  SecretAdd: vault.SecretAdd,
  SecretUpdate: vault.SecretUpdate,
  SecretReplace: vault.SecretReplace,
  CredentialRequestAnswer: vault.CredentialRequestAnswer,
  TokenCreate: accountContract.TokenCreate,
};
export const TRUST_ENVELOPES = Object.fromEntries(
  Object.entries(TRUST_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);
export function trustPaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const refusals = ['403'],
    workerId = pathParameter('workerId');
  const capabilityId = pathParameter('capabilityId'),
    ruleId = pathParameter('ruleId'),
    cardId = pathParameter('cardId'),
    secretName = pathParameter('name'),
    requestId = pathParameter('requestId'),
    tokenId = pathParameter('tokenId'),
    sessionId = pathParameter('sessionId');
  return {
    '/api/v1/trust': {
      get: operation(
        'trust.read',
        "The grants the account gave, the crossings allowed or blocked, each bot's reach, the decision numbers and what happened to pages",
        'TrustRead',
        { refusals },
      ),
    },
    '/api/v1/trust/computers': {
      get: operation(
        'trust.computers',
        "Which boundary each of the account's computers has",
        'TrustComputers',
        { refusals },
      ),
    },
    '/api/v1/trust/capabilities': {
      post: operation(
        'capability.grant',
        'A bot allowed to reach a host or send to a recipient, for a time',
        'CapabilityGranted',
        { body: 'CapabilityGrant', status: '201', refusals },
      ),
    },
    '/api/v1/trust/capabilities/{capabilityId}/revoke': {
      post: operation(
        'capability.revoke',
        'A grant taken back; the jobs that used it stop at their next check',
        'CapabilitiesLeft',
        { parameters: [capabilityId], body: 'NoBody', refusals },
      ),
    },
    '/api/v1/policy/rules': {
      post: operation(
        'policy.rule_save',
        'A rule for what a bot or a computer may do, saved against the revision the person saw',
        'PolicySnapshot',
        { body: 'PolicyRuleSave', refusals },
      ),
    },
    '/api/v1/policy/rules/{ruleId}/revoke': {
      post: operation(
        'policy.rule_revoke',
        'A rule removed against the revision the person saw',
        'PolicySnapshot',
        { parameters: [ruleId], body: 'PolicyRuleRevoke', refusals },
      ),
    },
    '/api/v1/policy/auto-review': {
      post: operation(
        'policy.auto_review',
        "Auto-review of a computer's commands turned on or off, for the workspace owner",
        'PolicySnapshot',
        { body: 'PolicyAutoReview', refusals },
      ),
    },
    '/api/v1/policy/test': {
      post: operation(
        'policy.test',
        'What the policy would do with one effect, for a bot or for the bot of a conversation; nothing is changed',
        'PolicyTested',
        { body: 'PolicyTest', refusals },
      ),
    },
    '/api/v1/policy-cards/{cardId}/decision': {
      post: operation(
        'policy_card.decide',
        'One yes or no to one exact card, with the rule or grant it offered if the person chose it',
        'PolicyCardDecided',
        { parameters: [cardId], body: 'PolicyCardDecision', refusals },
      ),
    },
    '/api/v1/policy-cards/{cardId}/narrow': {
      post: operation(
        'policy_card.narrow',
        'A card for a folder answered by denying one folder instead',
        'PolicyCardNarrowed',
        { parameters: [cardId], body: 'PolicyCardNarrow', refusals },
      ),
    },
    '/api/v1/computers/{workerId}/access-grants/revoke': {
      post: operation(
        'access_grant.revoke',
        'One file grant a computer was given for a bot taken back',
        'AccessGrantRevoked',
        { parameters: [workerId], body: 'AccessGrantRevoke', refusals },
      ),
    },
    '/api/v1/vault': {
      get: operation(
        'vault.read',
        "The account's secrets by name, scope and declared use, and the bots that may hold one; never a value",
        'VaultRead',
        { refusals },
      ),
    },
    '/api/v1/vault/secrets': {
      post: operation(
        'secret.add',
        'A secret kept for chosen bots; the value is sent once and never returned',
        'VaultRead',
        { body: 'SecretAdd', refusals },
      ),
    },
    '/api/v1/vault/secrets/{name}/update': {
      post: operation(
        'secret.update',
        'Which bots hold a secret and where it may be used',
        'VaultRead',
        { parameters: [secretName], body: 'SecretUpdate', refusals },
      ),
    },
    '/api/v1/vault/secrets/{name}/replace': {
      post: operation('secret.replace', "A secret's value replaced", 'VaultRead', {
        parameters: [secretName],
        body: 'SecretReplace',
        refusals,
      }),
    },
    '/api/v1/vault/secrets/{name}/delete': {
      post: operation('secret.delete', 'A secret deleted', 'VaultRead', {
        parameters: [secretName],
        body: 'NoBody',
        refusals,
      }),
    },
    '/api/v1/credential-requests/{requestId}/answer': {
      post: operation(
        'credential_request.answer',
        "A bot's request for a secret kept, allowed once, or cancelled",
        'CredentialRequestAnswered',
        { parameters: [requestId], body: 'CredentialRequestAnswer', refusals },
      ),
    },
    '/api/v1/tokens': {
      get: operation(
        'token.list',
        "The account's live personal tokens; never a secret",
        'TokenList',
        { refusals },
      ),
      post: operation(
        'token.create',
        'A personal token, its secret shown once; needs a sign-in from the last five minutes',
        'TokenCreated',
        { body: 'TokenCreate', status: '201', refusals },
      ),
    },
    '/api/v1/tokens/{tokenId}/revoke': {
      post: operation(
        'token.revoke',
        'A token revoked; its open streams close at once',
        'TokenRevoked',
        { parameters: [tokenId], body: 'NoBody', refusals },
      ),
    },
    '/api/v1/account/sessions': {
      get: operation(
        'session.list',
        "The account's signed-in devices, named from their user agent; never a session secret",
        'SessionList',
        { refusals },
      ),
    },
    '/api/v1/account/sessions/{sessionId}/revoke': {
      post: operation(
        'session.revoke',
        "Another of the account's devices signed out; its streams close and its push device goes",
        'SessionRevoked',
        { parameters: [sessionId], body: 'NoBody', refusals },
      ),
    },
  };
}
