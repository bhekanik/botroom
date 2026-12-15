import { useEffect, useState } from 'react';
import { BotroomWordmark } from '@/components';
import { BotFace, type FaceSpec } from '@/faces';
import { accessRequest, errorMessage } from '@/data';
import type { AccessInfo } from './access-flow';
import { appCallback, appHandoff, forgetAppSignIn, signedInHere } from './app-handoff';
import { signInHref } from './next-path';

const FACE: FaceSpec = { v: 1, body: 'blob', color: 'sky', eyes: 'pill', eyeScale: 1 };

type Phase =
  | { kind: 'loading' }
  | { kind: 'expired' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'ask'; name: string }
  | { kind: 'elsewhere' }
  | { kind: 'different-account' }
  | { kind: 'leaving' };

export function AppSignIn() {
  const [handoff] = useState(() => appHandoff(window.location.search));
  const [registration] = useState(() =>
    new URLSearchParams(window.location.search).get('addPasskeyFor'),
  );
  const [phase, setPhase] = useState<Phase>(() =>
    handoff ? { kind: 'loading' } : { kind: 'expired' },
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!handoff) return;
    let live = true;
    void (async () => {
      try {
        const info = await accessRequest<AccessInfo>('/api/access');
        if (!live) return;
        if (!info.user) {
          window.location.replace(signInHref(window.location.pathname + window.location.search));
          return;
        }
        if (!signedInHere(handoff.state)) setPhase({ kind: 'elsewhere' });
        else if (registration !== null && registration !== info.user.id)
          setPhase({ kind: 'different-account' });
        else setPhase({ kind: 'ask', name: info.user.name || info.user.email });
      } catch (error) {
        if (live) setPhase({ kind: 'unreachable', message: errorMessage(error) });
      }
    })();
    return () => {
      live = false;
    };
  }, [handoff, attempt, registration]);

  async function allow() {
    if (!handoff || busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (registration !== null) {
        const { authClient } = await import('./auth-client');
        const result = await authClient.passkey.addPasskey({
          name: navigator.platform || 'My passkey',
        });
        if (!result?.data || result.error)
          throw new Error(result?.error?.message || 'The passkey wasn’t added.');
        await returnFromRegistration(true);
        return;
      }
      const { code } = await accessRequest<{ code: string }>('/api/auth/app-handoff', handoff);
      forgetAppSignIn();
      setPhase({ kind: 'leaving' });
      window.location.assign(appCallback(handoff.state, code));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function returnFromRegistration(added: boolean) {
    if (!handoff) return;
    await accessRequest('/api/auth/sign-out', {}).catch(() => {});
    forgetAppSignIn();
    setPhase({ kind: 'leaving' });
    const search = new URLSearchParams({ state: handoff.state });
    if (added) search.set('added', 'true');
    window.location.assign(`botroom://passkey-registration?${search.toString()}`);
  }

  async function cancel() {
    if (!handoff || busy) return;
    setBusy(true);
    if (registration !== null) {
      await returnFromRegistration(false);
      return;
    }
    await accessRequest('/api/auth/sign-out', {}).catch(() => {});
    forgetAppSignIn();
    setPhase({ kind: 'leaving' });
    window.location.assign(appCallback(handoff.state));
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-[380px] flex-col items-center text-center">
        <BotFace
          face={FACE}
          state={phase.kind === 'loading' || phase.kind === 'leaving' ? 'thinking' : 'idle'}
          size={160}
          label="Botroom"
        />
        <BotroomWordmark size="sm" className="mt-6" />
        {phase.kind === 'expired' && (
          <div role="alert" className="mt-2">
            <h1 className="text-2xl font-semibold tracking-tight">This sign-in link has expired</h1>
            <p className="mt-2 text-base text-muted-foreground">Try again from the app.</p>
          </div>
        )}
        {phase.kind === 'unreachable' && (
          <div className="mt-2 flex w-full flex-col items-center">
            <div role="alert">
              <h1 className="text-2xl font-semibold tracking-tight">Can’t reach Botroom</h1>
              <p className="mt-2 text-base text-muted-foreground">{phase.message}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPhase({ kind: 'loading' });
                setAttempt((n) => n + 1);
              }}
              className="mt-6 h-10 w-full rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90"
            >
              Try again
            </button>
          </div>
        )}
        {phase.kind === 'elsewhere' && (
          <div className="mt-2 flex w-full flex-col items-center">
            <h1 className="text-2xl font-semibold tracking-tight">Sign in from the app</h1>
            <p className="mt-2 text-base text-muted-foreground">
              This browser is already signed in, so it can’t sign in the app. Open the Botroom app
              and choose Sign in with a passkey.
            </p>
            <a
              href="/"
              className="mt-7 flex h-10 w-full items-center justify-center rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90"
            >
              Go to Botroom
            </a>
          </div>
        )}
        {phase.kind === 'different-account' && (
          <div className="mt-2 flex w-full flex-col items-center">
            <h1 className="text-2xl font-semibold tracking-tight">
              You signed in to a different account
            </h1>
            <p className="mt-2 text-base text-muted-foreground">
              Go back to the app and sign in with the account you use there.
            </p>
            <button
              type="button"
              onClick={() => void cancel()}
              disabled={busy}
              className="mt-6 h-10 w-full rounded-[10px] bg-primary text-base font-medium text-primary-foreground disabled:opacity-50"
            >
              Go back to the app
            </button>
          </div>
        )}
        {phase.kind === 'ask' && (
          <div className="mt-2 flex w-full flex-col items-center">
            <h1 className="text-2xl font-semibold tracking-tight">
              {registration === null ? 'Sign in to the app?' : 'Add a passkey?'}
            </h1>
            <p className="mt-2 text-base text-muted-foreground">
              {registration === null
                ? `The Botroom app is asking to sign in as ${phase.name}.`
                : `Add a passkey for ${phase.name} on ${window.location.host}.`}
            </p>
            <button
              type="button"
              onClick={() => void allow()}
              disabled={busy}
              className="mt-7 h-10 w-full rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90 disabled:opacity-50"
            >
              {busy ? 'One moment…' : registration === null ? 'Sign in' : 'Add passkey'}
            </button>
            <button
              type="button"
              onClick={() => void cancel()}
              disabled={busy}
              className="mt-2 h-10 w-full rounded-[10px] text-base text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              Cancel
            </button>
            {problem && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {problem}
              </p>
            )}
          </div>
        )}
        {phase.kind === 'leaving' && (
          <p role="status" className="mt-2 text-base text-muted-foreground">
            Going back to the app…
          </p>
        )}
      </div>
    </main>
  );
}
