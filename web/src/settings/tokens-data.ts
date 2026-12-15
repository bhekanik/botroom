export type { Token } from '../../../contracts/generated/api-types.generated.ts';

export type TokenScopeChoice = 'read-chat' | 'read' | 'chat';
export const SCOPE_CHOICES: { value: TokenScopeChoice; label: string; scopes: string[] }[] = [
  { value: 'read-chat', label: 'Read and chat', scopes: ['chat', 'read'] },
  { value: 'read', label: 'Read only', scopes: ['read'] },
  { value: 'chat', label: 'Chat only', scopes: ['chat'] },
];
export const EXPIRY_CHOICES = [
  { value: '7', label: '7 days' },
  { value: '1', label: '1 day' },
  { value: '30', label: '30 days' },
];
export type NewToken = {
  name: string;
  scope: TokenScopeChoice;
  bots: string[] | null;
  days: number;
};

export class SignInAgain extends Error {
  constructor(message = 'Sign in again to create a token.') {
    super(message);
    this.name = 'SignInAgain';
  }
}

export const scopeWords = (scopes: readonly string[]): string => {
  const names = ['read', 'chat'].filter((scope) => scopes.includes(scope));
  return names.length === 2
    ? 'Read and chat'
    : names[0] === 'read'
      ? 'Read'
      : names[0] === 'chat'
        ? 'Chat'
        : 'No access';
};

export function botWords(
  bots: readonly string[] | null,
  names: ReadonlyMap<string, string>,
): string {
  if (bots === null) return 'All bots';
  const named = bots.map((id) => names.get(id)).filter((name): name is string => !!name);
  if (!named.length) return 'No bots left';
  return named.length <= 2
    ? named.join(', ')
    : `${named.slice(0, 2).join(', ')} and ${named.length - 2} more`;
}

const MINUTE = 60_000,
  HOUR = 3_600_000,
  DAY = 86_400_000;
export function usedWords(lastUsed: number | null, now: number): string {
  if (lastUsed === null) return 'Never used';
  const age = Math.max(0, now - lastUsed);
  if (age < MINUTE) return 'Used just now';
  const unit = (count: number, word: string) =>
    `Used ${count} ${word}${count === 1 ? '' : 's'} ago`;
  return age < HOUR
    ? unit(Math.floor(age / MINUTE), 'minute')
    : age < DAY
      ? unit(Math.floor(age / HOUR), 'hour')
      : unit(Math.floor(age / DAY), 'day');
}

export function expiryWords(expires: number, now: number): string {
  const date = new Date(expires).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return expires <= now ? `Expired ${date}` : `Expires ${date}`;
}
