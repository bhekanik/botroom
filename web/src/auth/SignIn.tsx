import { useEffect, useReducer, useState, type FormEvent } from 'react';
import { BotFace, type FaceSpec } from '@/faces';
import { accessRequest, errorMessage } from '@/data';
import { markAccountChanged } from '@/live';
import {
  accessMode,
  accessReducer,
  accessSubmission,
  canBegin,
  INITIAL_ACCESS_STATE,
  formViewKind,
  inviteToken,
  setupBlockedCopy,
  signInProblem,
  type AccessInfo,
  type AccessPhase,
  type SignInProblem,
  type SignInStep,
} from './access-flow';
import { authClient } from './auth-client';
import { forTheApp, rememberAppSignIn } from './app-handoff';
import { OnboardingFrame, WelcomeColleagues } from './OnboardingFrame';
import { PasswordForm } from './PasswordForm';
import { PasskeyOffer } from './PasskeyOffer';
import { SetupTokenForm } from './SetupTokenForm';

const FACE: FaceSpec = { v: 1, body: 'blob', color: 'sky', eyes: 'pill', eyeScale: 1 };
const passkeysAvailable = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window;

function isSetupPhase(phase: AccessPhase): boolean {
  if (phase.kind === 'passkey-offer') return true;
  if (phase.kind !== 'form') return false;
  if (phase.mode === 'setup' || phase.mode === 'invite') return true;
  return phase.mode === 'signin' && phase.info.setupRequired && !phase.info.setup;
}

function SetupBlockedView({
  heading,
  message,
  onTryAgain,
}: {
  heading: string;
  message: string;
  onTryAgain: () => void;
}) {
  return (
    <div className="flex w-full flex-col items-center text-center">
      <div role="status">
        <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.025em] text-balance">
          {heading}
        </h1>
        <p className="mt-2 text-base text-muted-foreground text-balance">{message}</p>
      </div>
      <button
        type="button"
        data-primary-cta=""
        onClick={onTryAgain}
        className="mt-6 h-11 w-full rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90"
      >
        Check again
      </button>
    </div>
  );
}

function SignInFormContent({
  phase,
  returnMessage,
  busy,
  problem,
  name,
  email,
  password,
  setupToken,
  onName,
  onEmail,
  onPassword,
  onSetupToken,
  onSubmit,
  onSubmitSetupToken,
  onPasskey,
  onTryAgain,
}: {
  phase: Extract<AccessPhase, { kind: 'form' }>;
  returnMessage: string | null;
  busy: boolean;
  problem: string;
  name: string;
  email: string;
  password: string;
  setupToken: string;
  onName: (value: string) => void;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  onSetupToken: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onSubmitSetupToken: (event: FormEvent) => void;
  onPasskey: () => void;
  onTryAgain: () => void;
}) {
  const kind = formViewKind(phase);
  if (kind === 'setup-token') {
    return (
      <SetupTokenForm
        busy={busy}
        problem={problem}
        setupToken={setupToken}
        onChange={onSetupToken}
        onSubmit={onSubmitSetupToken}
      />
    );
  }
  if (kind === 'setup-blocked') {
    return <SetupBlockedView {...setupBlockedCopy(phase.info.setupMode)} onTryAgain={onTryAgain} />;
  }
  return (
    <PasswordForm
      phase={phase}
      returnMessage={returnMessage}
      hasPasskeys={passkeysAvailable()}
      busy={busy}
      problem={problem}
      name={name}
      email={email}
      password={password}
      onName={onName}
      onEmail={onEmail}
      onPassword={onPassword}
      onSubmit={onSubmit}
      onPasskey={onPasskey}
    />
  );
}

function ProblemView({
  problem,
  onSignInInstead,
  onTryAgain,
}: {
  problem: SignInProblem;
  onSignInInstead: () => void;
  onTryAgain: () => void;
}) {
  const isInvite = problem.kind === 'invite';
  return (
    <div className="flex w-full flex-col items-center text-center">
      <div role="alert">
        <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.025em]">
          {problem.heading}
        </h1>
        <p className="mt-2 text-base text-muted-foreground">{problem.message}</p>
      </div>
      <button
        type="button"
        data-primary-cta=""
        onClick={isInvite ? onSignInInstead : onTryAgain}
        className="mt-6 h-11 w-full rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90"
      >
        {isInvite ? 'Sign in instead' : 'Try again'}
      </button>
    </div>
  );
}

function returnBanner(next: string | null): string | null {
  if (forTheApp(next)) return 'Sign in here first. The Botroom app asks you next.';
  if (next !== null) return 'Your session ended. Sign in to continue.';
  return null;
}

export function SignIn({ returnTo }: { returnTo?: string | undefined }) {
  const [state, dispatch] = useReducer(accessReducer, INITIAL_ACCESS_STATE);
  const { phase, problem, verifiedToken } = state;
  const busy = state.operation !== null;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState(() => inviteToken(window.location.hash));
  const [next] = useState(returnTo ?? null);
  const [attempt, setAttempt] = useState(0);
  const [setupToken, setSetupToken] = useState('');

  const done = () => {
    markAccountChanged();
    rememberAppSignIn(next);
    window.location.assign(next ?? '/');
  };

  useEffect(() => {
    let live = true;
    let step: SignInStep = 'access';
    void (async () => {
      try {
        const info = await accessRequest<AccessInfo>('/api/access');
        const mode = accessMode(info, invite);
        if (mode === 'signed-in') {
          window.location.replace(next ?? '/');
          return;
        }
        let address = info.setupEmail || '';
        if (invite) {
          step = 'invite';
          address = (await accessRequest<{ email: string }>('/api/access/invitation', { invite }))
            .email;
        }
        if (!live) return;
        setEmail(address);
        dispatch({ type: 'check-succeeded', mode, info, email: address });
      } catch (error) {
        if (live) dispatch({ type: 'check-failed', problem: signInProblem(error, step) });
      }
    })();
    return () => {
      live = false;
    };
  }, [invite, next, attempt]);

  function signInInstead() {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    dispatch({ type: 'check-started' });
    setInvite(null);
  }

  function tryAgain() {
    dispatch({ type: 'check-started' });
    setAttempt((n) => n + 1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase.kind !== 'form' || !canBegin(state, 'password')) return;
    dispatch({ type: 'begin', operation: 'password' });
    try {
      const request = accessSubmission(phase.mode, { email, name, password }, invite);
      await accessRequest(
        request.path,
        request.body,
        request.path === '/api/access/register' && verifiedToken
          ? { 'x-botroom-setup-token': verifiedToken }
          : {},
      );
      setPassword('');
      history.replaceState(null, '', window.location.pathname + window.location.search);
      if (phase.mode === 'signin') {
        done();
        return;
      }
      dispatch({ type: 'registered', passkeys: passkeysAvailable() });
      if (!passkeysAvailable()) done();
    } catch (error) {
      dispatch({ type: 'failed', operation: 'password', message: errorMessage(error) });
    } finally {
      dispatch({ type: 'finished', operation: 'password' });
    }
  }

  async function submitSetupToken(event: FormEvent) {
    event.preventDefault();
    const token = setupToken.trim();
    if (phase.kind !== 'form' || !canBegin(state, 'setup-token') || !token) return;
    dispatch({ type: 'begin', operation: 'setup-token' });
    try {
      const info = await accessRequest<AccessInfo>('/api/access', undefined, {
        'x-botroom-setup-token': token,
      });
      if (!info.setup) throw new Error('That setup token didn’t work.');
      setSetupToken('');
      setEmail(info.setupEmail || '');
      dispatch({ type: 'setup-token-accepted', token, info });
    } catch (error) {
      dispatch({ type: 'failed', operation: 'setup-token', message: errorMessage(error) });
    } finally {
      dispatch({ type: 'finished', operation: 'setup-token' });
    }
  }

  async function passkeySignIn() {
    if (!canBegin(state, 'passkey-sign-in')) return;
    dispatch({ type: 'begin', operation: 'passkey-sign-in' });
    try {
      const result = await authClient.signIn.passkey();
      if (result?.error) throw new Error(result.error.message || 'Passkey sign-in didn’t finish.');
      done();
    } catch (error) {
      dispatch({ type: 'failed', operation: 'passkey-sign-in', message: errorMessage(error) });
    } finally {
      dispatch({ type: 'finished', operation: 'passkey-sign-in' });
    }
  }

  async function addPasskey() {
    if (!canBegin(state, 'add-passkey')) return;
    dispatch({ type: 'begin', operation: 'add-passkey' });
    try {
      const result = await authClient.passkey.addPasskey({
        name: navigator.platform || 'My passkey',
      });
      if (result?.error) throw new Error(result.error.message || 'The passkey wasn’t added.');
      done();
    } catch (error) {
      dispatch({ type: 'failed', operation: 'add-passkey', message: errorMessage(error) });
    } finally {
      dispatch({ type: 'finished', operation: 'add-passkey' });
    }
  }

  const setupFlow = isSetupPhase(phase);
  const faceState = phase.kind === 'loading' || busy ? 'thinking' : 'idle';

  return (
    <OnboardingFrame
      step={setupFlow ? 'account' : undefined}
      completedSteps={phase.kind === 'passkey-offer' ? ['account'] : []}
    >
      <div className="flex flex-col items-center">
        {setupFlow ? (
          <WelcomeColleagues primaryFace={FACE} primaryState={faceState} primaryLabel="Botroom" />
        ) : (
          <BotFace face={FACE} state={faceState} size={120} greet label="Botroom" />
        )}

        <div className="mt-6 w-full rounded-[16px] border border-border bg-card p-6 shadow-card sm:p-8">
          {phase.kind === 'loading' && (
            <div className="flex flex-col items-center py-6 text-center">
              <p className="text-base text-muted-foreground">Connecting to your workspace…</p>
            </div>
          )}

          {phase.kind === 'problem' && (
            <ProblemView
              problem={phase.problem}
              onSignInInstead={signInInstead}
              onTryAgain={tryAgain}
            />
          )}

          {phase.kind === 'passkey-offer' && (
            <PasskeyOffer
              busy={busy}
              problem={problem}
              onAdd={() => void addPasskey()}
              onSkip={done}
            />
          )}

          {phase.kind === 'form' && (
            <SignInFormContent
              phase={phase}
              returnMessage={returnBanner(next)}
              busy={busy}
              problem={problem}
              name={name}
              email={email}
              password={password}
              setupToken={setupToken}
              onName={setName}
              onEmail={setEmail}
              onPassword={setPassword}
              onSetupToken={setSetupToken}
              onSubmit={(event) => void submit(event)}
              onSubmitSetupToken={(event) => void submitSetupToken(event)}
              onPasskey={() => void passkeySignIn()}
              onTryAgain={tryAgain}
            />
          )}
        </div>
      </div>
    </OnboardingFrame>
  );
}
