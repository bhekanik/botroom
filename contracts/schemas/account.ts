import { z } from './schema.ts';
import type {
  TokenCreated as Created,
  TokenList as List,
  TokenRevoked as Revoked,
  SessionList as Sessions,
  SessionRevoked as SessionEnded,
} from '../generated/api-types.generated.ts';

const Id = z.string().min(1).max(200);

export const TokenCreate = z.strictObject({
  name: z.string(),
  scopes: z.array(z.string()),
  bots: z.array(z.string()).max(100).nullable().optional(),
  days: z.number().optional(),
  hours: z.number().optional(),
});
export const Token = z.looseObject({
  id: Id,
  name: z.string(),
  scopes: z.array(z.string()),
  bots: z.array(z.string()).nullable(),
  created: z.number(),
  expires: z.number(),
  lastUsed: z.number().nullable(),
  expired: z.boolean(),
});
export const TokenCreated = Token.extend({ token: z.string().min(1) });
export const TokenList = z.looseObject({ tokens: z.array(Token) });
export const TokenRevoked = z.looseObject({ revoked: z.boolean() });
export const SessionSummary = z.looseObject({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  current: z.boolean(),
  label: z.string(),
  createdAt: z.number().int(),
  lastActiveAt: z.number().int(),
  push: z.boolean(),
});
export const SessionList = z.looseObject({ sessions: z.array(SessionSummary) });
export const SessionRevoked = z.looseObject({ revoked: z.boolean() });

export function parseTokenList(input: unknown): List {
  const result = TokenList.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your tokens. Try again.');
  return result.data;
}
export function parseTokenCreated(input: unknown): Created {
  const result = TokenCreated.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the token. Reload your tokens before making another.');
  return result.data;
}
export function parseTokenRevoked(input: unknown): Revoked {
  const result = TokenRevoked.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the revocation. Reload your tokens before trying again.');
  return result.data;
}
export function parseSessionList(input: unknown): Sessions {
  const result = SessionList.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your devices. Try again.');
  return result.data;
}
export function parseSessionRevoked(input: unknown): SessionEnded {
  const result = SessionRevoked.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the sign-out. Reload your devices before trying again.');
  return result.data;
}
