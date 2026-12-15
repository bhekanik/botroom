import { ApiError } from '@/data';
export type SetupMode = 'local' | 'tailscale' | 'token' | 'disabled';
export type AccessInfo = {
  user: { id?: string; name: string; email: string } | null;
  setupRequired: boolean;
  setup: boolean;
  setupMode?: SetupMode;
  setupEmail: string | null;
  canInvite?: boolean;
};
export type AccessMode = 'signed-in' | 'setup' | 'invite' | 'signin';

export function formViewKind(
  phase: Extract<AccessPhase, { kind: 'form' }>,
): 'setup-token' | 'setup-blocked' | 'password' {
  if (phase.mode === 'signin' && phase.info.setupRequired && !phase.info.setup) {
    return phase.info.setupMode === 'token' ? 'setup-token' : 'setup-blocked';
  }
  return 'password';
}

export function setupBlockedCopy(mode: SetupMode | undefined): {
  heading: string;
  message: string;
} {
  switch (mode) {
    case 'tailscale':
      return {
        heading: 'Open from the owner’s Tailscale account',
        message:
          'This workspace isn’t set up yet. Open Botroom while signed in to Tailscale as the workspace owner to create the first account.',
      };
    case 'local':
      return {
        heading: 'Finish setup on the server',
        message:
          'This workspace isn’t set up yet. Open Botroom directly on the computer running the server to create the first account.',
      };
    case 'disabled':
      return {
        heading: 'First-time setup is turned off',
        message:
          'This workspace doesn’t have an owner account yet, and setup is disabled on this server. Enable setup on the server first.',
      };
    default:
      return {
        heading: 'Workspace isn’t set up yet',
        message:
          'Open Botroom from the owner’s setup address to create the first account, then check again.',
      };
  }
}

export function inviteToken(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get('invite');
}

export function accessMode(info: AccessInfo, invite: string | null): AccessMode {
  if (info.user && !invite) return 'signed-in';
  return info.setup ? 'setup' : invite ? 'invite' : 'signin';
}

export function accessCopy(
  mode: AccessMode,
  info: AccessInfo,
): { heading: string; description: string; submit: string } {
  if (mode === 'setup')
    return {
      heading: 'Make yourself at home',
      description: info.setupEmail
        ? 'Choose your password. This is your private workspace.'
        : 'Create your owner account. This is your private workspace.',
      submit: 'Create account',
    };
  if (mode === 'invite')
    return {
      heading: 'You’re invited to Botroom',
      description: 'Choose a password to join this workspace.',
      submit: 'Create account',
    };
  return {
    heading: 'Welcome back',
    description: info.setupRequired
      ? 'This workspace isn’t set up yet. Open it from the owner’s setup address to create the first account.'
      : 'Sign in to your Botroom workspace.',
    submit: 'Sign in',
  };
}

export function accessSubmission(
  mode: Exclude<AccessMode, 'signed-in'>,
  fields: { email: string; name: string; password: string },
  invite: string | null,
):
  | { path: '/api/auth/sign-in/email'; body: { email: string; password: string } }
  | {
      path: '/api/access/register';
      body: { name: string; email?: string; password: string; invite?: string };
    } {
  if (mode === 'signin')
    return {
      path: '/api/auth/sign-in/email',
      body: { email: fields.email, password: fields.password },
    };
  const email = fields.email.trim();
  return {
    path: '/api/access/register',
    body: {
      name: fields.name.trim(),
      ...(mode === 'setup' && email ? { email } : {}),
      password: fields.password,
      ...(invite ? { invite } : {}),
    },
  };
}

export type SignInStep = 'access' | 'invite';
export type SignInProblem =
  | { kind: 'invite'; heading: string; message: string }
  | { kind: 'unreachable'; heading: string; message: string }
  | { kind: 'other'; heading: string; message: string };

export function signInProblem(error: unknown, step: SignInStep): SignInProblem {
  const status = error instanceof ApiError ? error.status : null;
  if ((error instanceof ApiError && error.network) || (status !== null && status >= 500)) {
    return {
      kind: 'unreachable',
      heading: 'Can’t reach Botroom',
      message: 'Check your connection to the Botroom server, then try again.',
    };
  }
  if (step === 'invite' && status !== null && status >= 400 && status < 500) {
    return {
      kind: 'invite',
      heading: 'This invite link has expired or was already used',
      message: 'Ask whoever invited you for a new one.',
    };
  }
  const message = error instanceof Error && error.message ? error.message : 'Sign-in didn’t open.';
  return { kind: 'other', heading: 'Can’t open sign-in', message };
}

export type AccessPhase =
  | { kind: 'loading' }
  | { kind: 'form'; mode: Exclude<AccessMode, 'signed-in'>; info: AccessInfo; email: string }
  | { kind: 'passkey-offer' }
  | { kind: 'problem'; problem: SignInProblem };

export type AccessOperation = 'password' | 'setup-token' | 'passkey-sign-in' | 'add-passkey';
export type AccessState = {
  phase: AccessPhase;
  operation: AccessOperation | null;
  problem: string;
  verifiedToken: string;
};
export type AccessEvent =
  | { type: 'check-started' }
  | {
      type: 'check-succeeded';
      mode: Exclude<AccessMode, 'signed-in'>;
      info: AccessInfo;
      email: string;
    }
  | { type: 'check-failed'; problem: SignInProblem }
  | { type: 'begin'; operation: AccessOperation }
  | { type: 'failed'; operation: AccessOperation; message: string }
  | { type: 'finished'; operation: AccessOperation }
  | { type: 'registered'; passkeys: boolean }
  | { type: 'setup-token-accepted'; token: string; info: AccessInfo };

export const INITIAL_ACCESS_STATE: AccessState = {
  phase: { kind: 'loading' },
  operation: null,
  problem: '',
  verifiedToken: '',
};

const STARTS_FROM: Record<AccessOperation, AccessPhase['kind']> = {
  password: 'form',
  'setup-token': 'form',
  'passkey-sign-in': 'form',
  'add-passkey': 'passkey-offer',
};

export function canBegin(state: AccessState, operation: AccessOperation): boolean {
  return state.operation === null && state.phase.kind === STARTS_FROM[operation];
}

export function accessReducer(state: AccessState, event: AccessEvent): AccessState {
  switch (event.type) {
    case 'check-started':
      return { ...state, phase: { kind: 'loading' } };
    case 'check-succeeded':
      return {
        ...state,
        phase: { kind: 'form', mode: event.mode, info: event.info, email: event.email },
      };
    case 'check-failed':
      return { ...state, phase: { kind: 'problem', problem: event.problem } };
    case 'begin':
      return canBegin(state, event.operation)
        ? { ...state, operation: event.operation, problem: '' }
        : state;
    case 'failed':
      return state.operation === event.operation ? { ...state, problem: event.message } : state;
    case 'finished':
      return state.operation === event.operation ? { ...state, operation: null } : state;
    case 'registered':
      return { ...state, phase: event.passkeys ? { kind: 'passkey-offer' } : { kind: 'loading' } };
    case 'setup-token-accepted':
      return {
        ...state,
        verifiedToken: event.token,
        phase: {
          kind: 'form',
          mode: 'setup',
          info: event.info,
          email: event.info.setupEmail || '',
        },
      };
  }
}
