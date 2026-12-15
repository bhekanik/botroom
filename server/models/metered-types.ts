import type { DatabaseSync } from 'node:sqlite';

import type { Context } from '@earendil-works/pi-ai';

import type { CostMeta, CostQuantity, Costs, SpendHoldHandle } from '../spend/index.ts';

import type { AccountCredential } from '../vault/index.ts';

import type { CustomProviders } from './custom-providers.ts';

import type { ModelAttemptInput } from './model-fallback.ts';

import type {
  ModelCallOptions,
  ModelChoiceRef,
  ModelRef,
  ModelResponse,
  ModelSet,
  PiModel,
} from './model-ref.ts';

import type { OpenRouter } from './openrouter.ts';

import type { AccountSubscription } from './subscriptions.ts';

export type CostOwner = {
  account?: string | null;
  chatId?: string | null;
  botId?: string | null;
  runId?: string | null;
};

export type ReasoningOverride = 'low' | 'medium' | 'high';

export type Requester = CostOwner & {
  account: string;
  valid?: () => boolean;
  reasoning?: ReasoningOverride | null;
};

export type RunUsage = (runId: string, quantity: CostQuantity) => void;

export type ModelUsage = {
  who?: CostOwner | null;
  model?: Pick<PiModel, 'provider' | 'id'> | null;
  message?: ModelResponse | null;
  kind: string;
  extra?: CostMeta | null;
  via?: unknown;
  runUsage?: RunUsage | null;
  report?: (error: unknown) => void;
};

export type SkipReason = 'no_key' | 'not_offered' | 'images' | 'quota';

export type RouteCheck =
  | { skip: SkipReason; model?: undefined }
  | { model: PiModel; skip?: undefined };

export type Attempt = ModelRef & { outcome: string; failure?: string | null };

export type AttemptLedger = {
  attempts(runId: string | null | undefined): Attempt[];
  record(runId: string | null | undefined, attempt: ModelAttemptInput): number;
};

export type FallbackRouting = {
  ledger: AttemptLedger;
  chain: (account: string) => ModelRef[];
  name: (account: string, ref: ModelRef) => string;
  routes?: (account: string, ref: ModelRef) => Promise<ModelRef[]>;
  changed: (chatId?: string | null) => void;
  route?: (account: string, provider: string) => string | null;
  limit?: (account: string, ref: ModelRef, resetMs: number | null) => number | null;
  limitedUntil?: (account: string, ref: ModelRef) => number | null;
  answered?: (account: string, ref: ModelRef) => void;
  resolve: (account: string, ref: ModelRef, context: Context | null) => RouteCheck;
  plan?(account: string | null, selected: ModelChoiceRef | null | undefined): ModelChoiceRef | null;
};

export type Begun = {
  stream: ReturnType<ModelSet['streamSimple']>;
  model: PiModel;
  via?: AccountCredential['owner'];
  hold?: SpendHoldHandle;
};

export type Forwarded =
  | { forwarded: false; message: ModelResponse }
  | { forwarded: true; message: ModelResponse | undefined };

export type FailedRoute = { ref: ModelRef; reason: string };

export type MeteredOptions = {
  db: DatabaseSync;
  requestOf: (chatId: string) => Requester | null | undefined;
  openrouter: Pick<OpenRouter, 'begin'> & Partial<Pick<OpenRouter, 'resolverModel'>>;
  custom?: Pick<CustomProviders, 'stream' | 'via' | 'resolverModel'> | null;
  costs: Pick<Costs, 'record'>;
  runUsage?: RunUsage | null;
  fallback?: FallbackRouting | null;
  subscriptionFor?: ((account: string) => AccountSubscription | null) | null;
  onConversationStart?: (who: Requester, model: PiModel) => void;
  report?: (error?: unknown) => void;
};

export type UtilityJobModels = ModelSet & {
  plan: (selected: ModelChoiceRef | null) => ModelChoiceRef | null;
};

export type MeteredModels = {
  bindSession: (sessionId: unknown, chatId: unknown) => void;
  utility: (
    who: (CostOwner & Pick<Requester, 'valid'>) | null | undefined,
    kind: string,
  ) => UtilityJobModels;
  completeSimple: (
    model: PiModel,
    context: Context,
    options?: ModelCallOptions,
  ) => Promise<ModelResponse>;
};
