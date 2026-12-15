import { ModelRankings } from './model-rankings.ts';

import { Credentials } from '../vault/index.ts';

import type { DatabaseSync } from 'node:sqlite';

import type { ModelCost } from '@earendil-works/pi-ai';

import type {
  CostBudgets,
  Costs,
  Micros,
  SpendHoldHandle,
  Timestamp,
  UnknownSpendHold,
} from '../spend/index.ts';

import type { AccountCredential, ProviderKeys } from '../vault/index.ts';

import type { RankEvidence } from './model-rankings.ts';

import type { Milliseconds, PiModel } from './model-ref.ts';

import type { RankingMode } from './model-settings.ts';

import type { OpenRouterList, TieredChoice } from './openrouter-catalog.ts';

export type Fetch = typeof globalThis.fetch;

export type ContextPart =
  | { type?: string; text?: unknown; thinking?: unknown; arguments?: unknown }
  | null
  | undefined;

export type CatalogSlot = {
  keyId: string;
  list?: OpenRouterList;
  models?: Map<string, PiModel>;
  prices?: Map<string, ModelCost | null>;
  slugs?: Map<string, string>;
  fetched?: Timestamp;
  error?: string | null;
  retryAt?: Timestamp;
  inflight?: Promise<OpenRouterList>;
};

export type RankedChoice = TieredChoice & Partial<RankEvidence>;

export type OpenRouterView = {
  curated: RankedChoice[];
  others: RankedChoice[];
  ranking: RankingMode;
};

export type PickerChoice = RankedChoice & { enabled: boolean };

export type OpenRouterPicker = {
  curated: PickerChoice[];
  others: PickerChoice[];
  ranking: RankingMode;
};

export type OpenRouterSpend = {
  from: Timestamp;
  amountMicros: Micros;
  reservedMicros: Micros;
  currency: string;
};

export type OpenRouterStatus = {
  connected: boolean;
  readable?: boolean;
  last4?: string;
  updated?: Timestamp;
  usingHouseholdKey: boolean;
  householdCanUse?: boolean;
  unknownHolds: UnknownSpendHold[];
  storage: boolean;
  monthlyCapMicros: Micros | null;
  spend: OpenRouterSpend;
  models: { fetched: Timestamp | null | undefined; error: string | null };
};

export type BegunRequest = {
  apiKey: string;
  model: PiModel;
  reservation: string;
  hold: SpendHoldHandle;
  via: AccountCredential['owner'];
};

export type OpenRouterOptions = {
  db: DatabaseSync;
  keys: ProviderKeys;
  credentials?: Credentials;
  costs: Costs;
  catalog: () => readonly PiModel[];
  fetch?: Fetch;
  now?: () => Timestamp;
  ttlMs?: Milliseconds;
  retryMs?: Milliseconds;
  timeoutMs?: Milliseconds;
  periodStart?: () => Timestamp;
  rankings?: ModelRankings;
  budgets?: CostBudgets | null;
};
