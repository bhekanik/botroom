import { ModelRuntime } from '@earendil-works/pi-coding-agent';

import type { DatabaseSync } from 'node:sqlite';

import type { AnyModel, AuthResult } from '@earendil-works/pi-ai';

import type { ModelRuntimeAuthOverrides } from '@earendil-works/pi-coding-agent';

import type { AccountCredential } from '../vault/index.ts';

import type { Timestamp } from '../spend/index.ts';

import type { Milliseconds, ModelSet, PiModel } from './model-ref.ts';

import type { Subscriptions } from './subscription-sign-in.ts';

export type SignInRuntime = Pick<
  ModelRuntime,
  'getModel' | 'getModels' | 'streamSimple' | 'login' | 'logout'
> & { refresh?: ModelRuntime['refresh'] };

export type SubscriptionRuntime = SignInRuntime &
  Pick<ModelRuntime, 'isUsingSubscription'> & {
    getAuth(
      target: string | AnyModel,
      overrides?: ModelRuntimeAuthOverrides,
    ): Promise<AuthResult | undefined>;
  };

export type GuardedModels = ModelSet;

export type SubscriptionChoice = {
  provider: string;
  id: string;
  name: string;
  input?: PiModel['input'];
  contextWindow?: number;
};

export type SignInStatus =
  | 'pending'
  | 'finishing'
  | 'cancelled'
  | 'expired'
  | 'completed'
  | 'failed';

export type SignInEvent = 'saved' | 'cancel' | 'expire' | 'fail' | 'refreshed';

export type SignInPrompt = { id: string; resolve: (value: string) => void };

export type PromptAnswered = { submitted: true };

export type SignInFlow = {
  id: string;
  status: SignInStatus;
  expires: Timestamp;
  controller: AbortController;
  timer?: NodeJS.Timeout;
  done?: Promise<void>;
  url?: string;
  prompt?: SignInPrompt;
  error?: string;
  expired?: boolean;
  settled?: boolean;
};

export type SignInStatusView = {
  provider: string;
  method: string;
  flow: {
    id: string;
    status: SignInStatus;
    expires: Timestamp;
    url?: string;
    prompt?: { id: string; message: string; placeholder: string };
    error?: string;
  } | null;
};

export type OpenedSubscription = {
  models: SignInRuntime;
  guarded: GuardedModels;
  choices: (rejected?: (provider: string) => void) => Promise<SubscriptionChoice[]>;
};

export type AccountEntry = OpenedSubscription & {
  account: string;
  list: SubscriptionChoice[];
  catalog: SubscriptionChoice[];
  generation: number;
  signingOut: boolean;
  expired: Set<string>;
  login: Subscriptions;
  signOutPromise?: Promise<RefreshResult> | null;
};

export type AccountEntryDraft = Omit<AccountEntry, 'login' | 'catalog'> &
  Partial<Pick<AccountEntry, 'login' | 'catalog'>>;

export type Readiness = Pick<AccountEntry, 'generation' | 'signingOut' | 'expired'>;

export type RefreshResult = { connected: boolean; models: SubscriptionChoice[] };

export type Serving = { entry: AccountEntry; holder: string; via: AccountCredential['owner'] };

export type AccountSubscription = Pick<GuardedModels, 'streamSimple'> & {
  via: (model: PiModel) => AccountCredential['owner'];
};

export type SubscriptionAccountsOptions = {
  db: DatabaseSync;
  open: (account: string) => OpenedSubscription | Promise<OpenedSubscription>;
  owner: string;
  shared?: OpenedSubscription | null;
  household?: () => boolean;
  timeoutMs?: Milliseconds;
  ttlMs?: Milliseconds;
  retryMs?: Milliseconds;
  onChange?: () => void;
  onStatus?: (account: string) => void;
  onSignedIn?: (account: string, provider: string) => void;
  report?: (message: string) => void;
  now?: () => Timestamp;
};
