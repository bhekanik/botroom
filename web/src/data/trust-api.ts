import { getV1, postV1 } from '@/data/api';
import type {
  AccessGrantRevoke,
  CapabilityGrant,
  CredentialRequestAnswer,
  PolicyAutoReview,
  PolicyCardDecision,
  PolicyCardNarrow,
  PolicyRuleSave,
  PolicyTest,
  SecretAdd,
  SecretReplace,
  SecretUpdate,
  TokenCreate,
} from '../../../contracts/generated/api-types.generated.ts';
import {
  parseTrust,
  parseTrustComputers,
  parseCapabilityGranted,
  parseCapabilitiesLeft,
  parsePolicySnapshot,
  parsePolicyTested,
  parsePolicyCardDecided,
  parsePolicyCardNarrowed,
  parseAccessGrantRevoked,
  parseCredentialRequestAnswered,
  parseVault,
  parseVaultSaved,
  parseTokenCreated,
  parseTokenList,
  parseTokenRevoked,
  parseSessionList,
  parseSessionRevoked,
} from '../../../contracts/generated/client.generated.mjs';

const part = encodeURIComponent;

export const readTrust = async (signal?: AbortSignal) =>
  parseTrust(await getV1('/api/v1/trust', signal));
export const readTrustComputers = async (signal?: AbortSignal) =>
  parseTrustComputers(await getV1('/api/v1/trust/computers', signal));
export const grantCapability = async (input: CapabilityGrant) =>
  parseCapabilityGranted(await postV1('/api/v1/trust/capabilities', input));
export const revokeCapability = async (id: string) =>
  parseCapabilitiesLeft(await postV1(`/api/v1/trust/capabilities/${part(id)}/revoke`, {}));
export const saveRule = async (input: PolicyRuleSave) =>
  parsePolicySnapshot(await postV1('/api/v1/policy/rules', input));
export const revokeRule = async (id: string, expectedRevision: number) =>
  parsePolicySnapshot(
    await postV1(`/api/v1/policy/rules/${part(id)}/revoke`, { expectedRevision }),
  );
export const setAutoReview = async (input: PolicyAutoReview) =>
  parsePolicySnapshot(await postV1('/api/v1/policy/auto-review', input));
export const testPolicy = async (input: PolicyTest) =>
  parsePolicyTested(await postV1('/api/v1/policy/test', input));
export const decideCard = async (id: string, input: PolicyCardDecision) =>
  parsePolicyCardDecided(await postV1(`/api/v1/policy-cards/${part(id)}/decision`, input));
export const narrowCard = async (id: string, input: PolicyCardNarrow) =>
  parsePolicyCardNarrowed(await postV1(`/api/v1/policy-cards/${part(id)}/narrow`, input));
export const revokeAccessGrant = async (workerId: string, input: AccessGrantRevoke) =>
  parseAccessGrantRevoked(
    await postV1(`/api/v1/computers/${part(workerId)}/access-grants/revoke`, input),
  );

export const readVault = async (signal?: AbortSignal) =>
  parseVault(await getV1('/api/v1/vault', signal));
export const addSecret = async (input: SecretAdd) =>
  parseVaultSaved(await postV1('/api/v1/vault/secrets', input));
export const updateSecret = async (name: string, input: SecretUpdate) =>
  parseVaultSaved(await postV1(`/api/v1/vault/secrets/${part(name)}/update`, input));
export const replaceSecret = async (name: string, input: SecretReplace) =>
  parseVaultSaved(await postV1(`/api/v1/vault/secrets/${part(name)}/replace`, input));
export const deleteSecret = async (name: string) =>
  parseVaultSaved(await postV1(`/api/v1/vault/secrets/${part(name)}/delete`, {}));
export const answerCredentialRequest = async (id: string, input: CredentialRequestAnswer) =>
  parseCredentialRequestAnswered(
    await postV1(`/api/v1/credential-requests/${part(id)}/answer`, input),
  );

export const listTokens = async () => parseTokenList(await getV1('/api/v1/tokens'));
export const createToken = async (input: TokenCreate) =>
  parseTokenCreated(await postV1('/api/v1/tokens', input));
export const revokeToken = async (id: string) =>
  parseTokenRevoked(await postV1(`/api/v1/tokens/${part(id)}/revoke`, {}));
export const listSessions = async (signal?: AbortSignal) =>
  parseSessionList(await getV1('/api/v1/account/sessions', signal));
export const revokeSession = async (id: string) =>
  parseSessionRevoked(await postV1(`/api/v1/account/sessions/${part(id)}/revoke`, {}));
