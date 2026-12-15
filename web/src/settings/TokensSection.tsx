import { useId, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { ApiError, accessRequest, useAccess, createToken, listTokens, revokeToken } from '@/data';
import { loadAuthClient } from '@/auth';
import { useWorkspace } from '@/workspace-context';
import { SecretBotsField } from './SecretBots';
import {
  CopyButton,
  Group,
  Help,
  InlineError,
  Row,
  destructiveButton,
  fieldClass,
  groupAction,
  primaryButton,
  quietButton,
  QuietSelect,
} from '@/forms';
import { useAction } from '@/forms';
import {
  EXPIRY_CHOICES,
  SCOPE_CHOICES,
  SignInAgain,
  botWords,
  expiryWords,
  scopeWords,
  usedWords,
  type NewToken,
  type Token,
  type TokenScopeChoice,
} from './tokens-data';

export type TokenBot = { id: string; name: string };
export type TokensPanelProps = {
  tokens: readonly Token[] | null;
  loadError?: string | null;
  onRetry?: () => void;
  bots: readonly TokenBot[];
  recentSignIn: boolean;
  passkeys: boolean;
  onCreate: (token: NewToken) => Promise<string>;
  onSignInAgain: (password: string | null) => Promise<void>;
  onRevoke: (token: Token) => void;
  revokeError?: string | null;
  now?: number;
};

type Step = { kind: 'idle' } | { kind: 'form' } | { kind: 'created'; name: string; secret: string };

export function TokensPanel({
  tokens,
  loadError,
  onRetry,
  bots,
  recentSignIn,
  passkeys,
  onCreate,
  onSignInAgain,
  onRevoke,
  revokeError,
  now = Date.now(),
}: TokensPanelProps) {
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const names = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots]);
  return (
    <div className="flex flex-col gap-2">
      <Group
        title="Tokens"
        action={
          step.kind === 'idle' && (
            <button type="button" className={groupAction} onClick={() => setStep({ kind: 'form' })}>
              New token
            </button>
          )
        }
      >
        {tokens === null ? (
          loadError ? (
            <Row label="Couldn’t load your tokens" help={loadError}>
              {onRetry && (
                <button type="button" className={quietButton} onClick={onRetry}>
                  Try again
                </button>
              )}
            </Row>
          ) : (
            <Row label="Loading tokens…" />
          )
        ) : !tokens.length ? (
          <Row
            label="No tokens yet"
            help="A token lets a script or another app read and chat as you, without your password. It cannot approve a card or change a setting."
          />
        ) : (
          tokens.map((token) => (
            <Row
              key={token.id}
              label={
                <span className="flex items-center gap-2">
                  <KeyRound
                    aria-hidden
                    className="size-4 text-muted-foreground"
                    strokeWidth={1.75}
                  />
                  {token.name}
                </span>
              }
              help={[
                scopeWords(token.scopes),
                botWords(token.bots, names),
                usedWords(token.lastUsed, now),
                expiryWords(token.expires, now),
              ].join(' · ')}
            >
              <button
                type="button"
                className={destructiveButton}
                aria-label={`Revoke ${token.name}`}
                onClick={() => onRevoke(token)}
              >
                Revoke
              </button>
            </Row>
          ))
        )}
      </Group>
      <InlineError message={revokeError} />
      {step.kind === 'form' &&
        (recentSignIn ? (
          <NewTokenForm
            bots={bots}
            onCancel={() => setStep({ kind: 'idle' })}
            onCreate={onCreate}
            onSignInAgain={onSignInAgain}
            passkeys={passkeys}
            onCreated={(name, secret) => setStep({ kind: 'created', name, secret })}
          />
        ) : (
          <SignInAgainForm
            passkeys={passkeys}
            onCancel={() => setStep({ kind: 'idle' })}
            onSignInAgain={onSignInAgain}
          />
        ))}
      {step.kind === 'created' && (
        <CreatedToken
          name={step.name}
          secret={step.secret}
          onDone={() => setStep({ kind: 'idle' })}
        />
      )}
    </div>
  );
}

function SignInAgainForm({
  passkeys,
  onCancel,
  onSignInAgain,
}: {
  passkeys: boolean;
  onCancel: () => void;
  onSignInAgain: TokensPanelProps['onSignInAgain'];
}) {
  const id = useId(),
    action = useAction();
  const [password, setPassword] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action.run('password', () => onSignInAgain(password));
  };
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-[14px] bg-muted/55 p-4 dark:bg-muted/60"
      aria-label="Sign in again"
    >
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Sign in again to make a token</h3>
        <p className="text-sm text-muted-foreground">
          A new token needs a sign-in from the last five minutes. This keeps a stolen session from
          making one.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-password`} className="text-sm text-foreground/90">
          Password
        </label>
        <input
          id={`${id}-password`}
          type="password"
          autoComplete="current-password"
          className={fieldClass}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      <InlineError message={action.error} className="px-0" />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {passkeys && (
          <button
            type="button"
            className={quietButton}
            disabled={!!action.pending}
            onClick={() => void action.run('passkey', () => onSignInAgain(null))}
          >
            Use a passkey
          </button>
        )}
        <button
          type="button"
          className={quietButton}
          disabled={!!action.pending}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={!!action.pending || !password}>
          Sign in
        </button>
      </div>
    </form>
  );
}

function NewTokenForm({
  bots,
  passkeys,
  onCancel,
  onCreate,
  onSignInAgain,
  onCreated,
}: {
  bots: readonly TokenBot[];
  passkeys: boolean;
  onCancel: () => void;
  onCreate: TokensPanelProps['onCreate'];
  onSignInAgain: TokensPanelProps['onSignInAgain'];
  onCreated: (name: string, secret: string) => void;
}) {
  const id = useId(),
    action = useAction();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<TokenScopeChoice>('read-chat');
  const [allBots, setAllBots] = useState(true);
  const [botIds, setBotIds] = useState<string[]>([]);
  const [days, setDays] = useState('7');
  const [expired, setExpired] = useState(false);
  const named = !allBots && botIds.length === 0;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action.run('create', async () => {
      try {
        onCreated(
          name.trim(),
          await onCreate({
            name: name.trim(),
            scope,
            bots: allBots ? null : botIds,
            days: Number(days),
          }),
        );
      } catch (error) {
        if (error instanceof SignInAgain) setExpired(true);
        throw error;
      }
    });
  };
  if (expired)
    return (
      <SignInAgainForm
        passkeys={passkeys}
        onCancel={onCancel}
        onSignInAgain={async (password) => {
          await onSignInAgain(password);
          setExpired(false);
        }}
      />
    );
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-[14px] bg-muted/55 p-4 dark:bg-muted/60"
      aria-label="New token"
    >
      <h3 className="text-base font-medium">New token</h3>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-sm text-foreground/90">
          Name
        </label>
        <input
          id={`${id}-name`}
          className={fieldClass}
          value={name}
          maxLength={60}
          placeholder="My script"
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <span id={`${id}-scope`} className="text-sm text-foreground/90">
          What it can do
        </span>
        <QuietSelect
          value={scope}
          options={SCOPE_CHOICES.map(({ value, label }) => ({ value, label }))}
          onChange={setScope}
          label="What it can do"
        />
      </div>
      <SecretBotsField
        legend="Bots it can use"
        bots={[...bots]}
        botIds={botIds}
        allBots={allBots}
        onAllBots={setAllBots}
        onBotIds={(next) => setBotIds(next)}
        noBots="You have no bots yet."
        unscoped="Choose a bot, or switch on all your bots."
      />
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-foreground/90">Lasts</span>
        <QuietSelect
          value={days}
          options={EXPIRY_CHOICES}
          onChange={setDays}
          label="How long it lasts"
        />
      </div>
      <InlineError message={action.error} className="px-0" />
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className={quietButton}
          disabled={!!action.pending}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className={primaryButton}
          disabled={!!action.pending || !name.trim() || named}
        >
          Make token
        </button>
      </div>
    </form>
  );
}

function CreatedToken({
  name,
  secret,
  onDone,
}: {
  name: string;
  secret: string;
  onDone: () => void;
}) {
  return (
    <div
      className="flex flex-col gap-3 rounded-[14px] bg-muted/55 p-4 dark:bg-muted/60"
      role="status"
      aria-label={`${name} token`}
    >
      <h3 className="text-base font-medium">{name} is ready</h3>
      <div className="flex items-start gap-2">
        <code
          aria-label="Token value"
          className="min-w-0 flex-1 px-1 py-1 font-mono text-[13px] leading-5 [overflow-wrap:anywhere]"
        >
          {secret}
        </code>
        <CopyButton value={secret} label="Copy token" className="size-8" />
      </div>
      <Help className="px-0">
        This is the only time you can see it. Copy it now and keep it private. If you lose it,
        revoke it and make another.
      </Help>
      <div className="flex justify-end">
        <button type="button" className={primaryButton} onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

const tokensKey = ['settings', 'tokens'] as const;

export function TokensSection() {
  const client = useQueryClient();
  const access = useAccess();
  const { state } = useWorkspace();
  const query = useQuery({
    queryKey: tokensKey,
    queryFn: async () => (await listTokens()).tokens,
    retry: false,
  });
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const bots = useMemo(
    () => state.bots.map((bot) => ({ id: bot.id, name: bot.name })),
    [state.bots],
  );

  const create = async (token: NewToken) => {
    const choice = SCOPE_CHOICES.find((entry) => entry.value === token.scope);
    if (!choice) throw new Error('Choose what the token can do.');
    try {
      const created = await createToken({
        name: token.name,
        scopes: choice.scopes,
        bots: token.bots,
        days: token.days,
      });
      void client.invalidateQueries({ queryKey: tokensKey });
      return created.token;
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        void access.refetch();
        throw new SignInAgain();
      }
      throw error;
    }
  };
  const signInAgain = async (password: string | null) => {
    if (password === null) {
      const { authClient } = await loadAuthClient();
      const result = await authClient.signIn.passkey();
      if (result?.error) throw new Error(result.error.message || 'The passkey wasn’t accepted.');
    } else {
      const email = access.data?.user?.email;
      if (!email) throw new Error('Reload the page, then try again.');
      await accessRequest('/api/auth/sign-in/email', { email, password });
    }
    await access.refetch();
  };
  const revoke = (token: Token) => {
    setRevokeError(null);
    const before = client.getQueryData<Token[]>(tokensKey) ?? [];
    client.setQueryData<Token[]>(
      tokensKey,
      before.filter((item) => item.id !== token.id),
    );
    revokeToken(token.id).catch((error: unknown) => {
      client.setQueryData<Token[]>(tokensKey, before);
      setRevokeError(
        `Couldn’t revoke ${token.name}: ${error instanceof Error ? error.message : 'try again'}.`,
      );
    });
  };
  return (
    <TokensPanel
      tokens={query.data ?? null}
      loadError={query.error?.message ?? null}
      onRetry={() => void query.refetch()}
      bots={bots}
      recentSignIn={access.data?.recentSignIn ?? false}
      passkeys={typeof window !== 'undefined' && 'PublicKeyCredential' in window}
      onCreate={create}
      onSignInAgain={signInAgain}
      onRevoke={revoke}
      revokeError={revokeError}
    />
  );
}
