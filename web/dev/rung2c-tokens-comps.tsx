import '../src/lib/zod-config';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import { TokensPanel, type TokensPanelProps } from '../src/settings/TokensSection';
import type { Token } from '../src/settings/tokens-data';

const params = new URLSearchParams(location.search);
const comp = params.get('comp') ?? 'list';
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark');

const NOW = Date.UTC(2026, 10, 13, 12, 0, 0);
const DAY = 86_400_000;
const BOTS = [
  { id: 'chef', name: 'Chef' },
  { id: 'butler', name: 'ButlerBot' },
  { id: 'dev', name: 'DevBot' },
];
const TOKENS: Token[] = [
  {
    id: 't1',
    name: 'Shell script on my laptop',
    scopes: ['chat', 'read'],
    bots: null,
    created: NOW - 3 * DAY,
    expires: NOW + 4 * DAY,
    lastUsed: NOW - 5 * 60_000,
    expired: false,
  },
  {
    id: 't2',
    name: 'Chef kitchen display',
    scopes: ['read'],
    bots: ['chef'],
    created: NOW - 9 * DAY,
    expires: NOW + 21 * DAY,
    lastUsed: NOW - 2 * DAY,
    expired: false,
  },
  {
    id: 't3',
    name: 'Nightly report',
    scopes: ['chat'],
    bots: ['butler', 'dev'],
    created: NOW - 8 * DAY,
    expires: NOW - DAY,
    lastUsed: null,
    expired: true,
  },
];

function Comp() {
  const [tokens, setTokens] = useState<Token[] | null>(comp === 'empty' ? [] : TOKENS);
  const props: TokensPanelProps = {
    tokens,
    bots: BOTS,
    recentSignIn: comp !== 'sign-in',
    passkeys: true,
    now: NOW,
    onCreate: async () => 'brt_k3JcQm0v8WnZ1p9xYh2dLrT7uAeBsFgNiOoPqRvS5wX',
    onSignInAgain: async () => {},
    onRevoke: (token) => setTokens((list) => (list ?? []).filter((item) => item.id !== token.id)),
    revokeError:
      comp === 'revoke-error' ? 'Couldn’t revoke Nightly report: Cannot connect to Botroom.' : null,
  };
  return (
    <div className="mx-auto flex min-h-dvh max-w-[640px] flex-col gap-7 bg-background px-4 py-8 text-foreground sm:px-6">
      <h2 className="text-xl font-semibold">Account</h2>
      <TokensPanel {...props} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Comp />
  </StrictMode>,
);
