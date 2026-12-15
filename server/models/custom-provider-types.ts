import { Credentials } from '../vault/index.ts';

import type { DatabaseSync } from 'node:sqlite';

import type { ConnectionOptions } from 'node:tls';

import type { Model } from '@earendil-works/pi-ai';

import type { Timestamp } from '../spend/index.ts';

import type {
  AccountCredential,
  HeldCredential,
  ProviderKeyStatus,
  ProviderKeys,
} from '../vault/index.ts';

import type { InputKind, Milliseconds } from './model-ref.ts';

import type { ModelFilter } from './custom-provider-validation.ts';

export type CustomProviderRow = {
  id: string;
  account: string;
  name: string;
  baseUrl: string;
  reachVia: string | null;
  filter: string;
  fetched: Timestamp | null;
  created: Timestamp;
  updated: Timestamp;
};

export type CustomProvider = Omit<CustomProviderRow, 'filter'> & { filter: ModelFilter };

export type CustomModelRow = {
  provider: string;
  model: string;
  enabled: number;
  manual: number;
  listed: number;
  contextWindow: number | null;
  vision: number | null;
  updated: Timestamp;
};

export type ProviderAccess = {
  row: CustomProvider;
  credential: HeldCredential;
  via: AccountCredential['owner'];
};

export type ProviderForm = {
  name?: unknown;
  baseUrl?: unknown;
  key?: unknown;
  reachVia?: unknown;
  filter?: unknown;
  models?: unknown;
};

export type KeyView =
  | ProviderKeyStatus
  | { connected: true; last4?: undefined; readable?: undefined; updated?: undefined };

export type CompatibleModel = Model<'openai-completions'>;

export type CustomProvidersOptions = {
  db: DatabaseSync;
  keys: ProviderKeys;
  credentials?: Credentials;
  now?: () => Timestamp;
  timeoutMs?: Milliseconds;
  tls?: ConnectionOptions;
};

export type CustomChoice = {
  provider: string;
  id: string;
  name: string;
  group: string;
  input: InputKind[];
  payPerUse: false;
  custom: true;
  tools: true;
  contextWindow?: number;
};
