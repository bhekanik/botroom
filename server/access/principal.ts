export const WORKSPACE_OWNER = 'owner';
export function accountKey(identity?: { owner?: unknown; accountId?: unknown } | null): string {
  if (!identity || identity.owner !== false) return WORKSPACE_OWNER;
  if (typeof identity.accountId !== 'string' || !identity.accountId)
    throw new Error('Signed-in account is missing.');
  return `account:${identity.accountId}`;
}
export const SELF = 'self';
export const HOUSEHOLD_OWNER = 'household-owner';
export const HOME_WORKSPACE = '~';
export type Principal = Readonly<{
  account: string;
  accountId: string;
  context: string;
  token?: TokenGrant;
  sessionStartedAt?: number;
}>;
export type TokenGrant = Readonly<{
  id: string;
  name: string;
  scopes: readonly string[];
  bots: readonly string[] | null;
}>;
