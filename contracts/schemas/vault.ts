import { z } from './schema.ts';
import type {
  VaultRead as Vault,
  CredentialRequestAnswered as Answered,
} from '../generated/api-types.generated.ts';

const Id = z.string().min(1).max(200);
const SecretName = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);
const Values = z.record(z.string(), z.string());
const Use = z.strictObject({
  hosts: z.array(z.string()).optional(),
  commands: z.array(z.string()).optional(),
});
const Field = z.strictObject({ name: z.string(), label: z.string(), secret: z.boolean() });

export const VaultRead = z.looseObject({
  available: z.boolean(),
  canConnectStarling: z.boolean().optional(),
  savedStarling: z
    .strictObject({
      botId: Id,
      fingerprint: Id,
      approved: z.boolean(),
    })
    .optional(),
  bots: z.array(z.strictObject({ id: Id, name: z.string() })),
  secrets: z.array(
    z.looseObject({
      id: z.string(),
      name: SecretName,
      label: z.string(),
      purpose: z.string(),
      fields: z.array(z.looseObject(Field.shape)),
      use: z.looseObject({
        serverConnector: z.string().optional(),
        hosts: z.array(z.string()),
        commands: z.array(z.string()),
      }),
      botIds: z.array(z.string()),
      botNames: z.array(z.string()),
      allBots: z.boolean(),
      created: z.number(),
      updated: z.number(),
      lastUsed: z.number().nullable(),
      readable: z.boolean(),
    }),
  ),
  audit: z.array(
    z.looseObject({
      id: z.number().int(),
      created: z.number(),
      event: z.string(),
      name: z.string(),
      botId: z.string().nullable(),
      botName: z.string().nullable(),
      chatId: z.string().nullable(),
      jobId: z.string().nullable(),
      detail: z.string(),
    }),
  ),
});
export const SecretAdd = z.strictObject({
  connector: z.literal('starling_read').optional(),
  name: SecretName,
  label: z.string(),
  purpose: z.string().optional(),
  fields: z.array(Field).optional(),
  use: Use.optional(),
  botIds: z.array(Id).max(64).optional(),
  allBots: z.boolean().optional(),
  values: Values,
});
export const SecretUpdate = z.strictObject({
  starling: z
    .strictObject({
      action: z.enum(['approve', 'revoke']),
      botId: Id,
      fingerprint: Id,
    })
    .optional(),
  botIds: z.array(Id).max(64).optional(),
  allBots: z.boolean().optional(),
  use: Use.optional(),
});
export const SecretReplace = z.strictObject({ values: Values });

export const CredentialRequestAnswer = z.strictObject({
  chatId: Id,
  fingerprint: Id,
  actionId: Id,
  action: z.enum(['save', 'allow', 'cancel']),
  values: Values.optional(),
});
export const CredentialRequestAnswered = z.looseObject({
  id: Id,
  status: z.string(),
  name: z.string(),
});

export function parseVault(input: unknown): Vault {
  const result = VaultRead.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your secrets. Try again.');
  return result.data;
}
export function parseVaultSaved(input: unknown): Vault {
  const result = VaultRead.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the vault change. Check your secrets before trying again.');
  return result.data;
}
export function parseCredentialRequestAnswered(input: unknown): Answered {
  const result = CredentialRequestAnswered.safeParse(input);
  if (!result.success)
    throw new Error(
      'Couldn’t confirm the credential answer. Reload the request before trying again.',
    );
  return result.data;
}
