import { randomBytes } from 'node:crypto';

import { HOUSEHOLD_OWNER, WORKSPACE_OWNER } from '../access/index.ts';

import { checkBaseUrl, checkReachVia } from './own-server.ts';

import { Credentials, isCustomProvider, CUSTOM_PREFIX } from '../vault/index.ts';

import type { DatabaseSync } from 'node:sqlite';

import type { ConnectionOptions } from 'node:tls';

import type { AssistantMessageEventStream, Context } from '@earendil-works/pi-ai';

import type { Timestamp } from '../spend/index.ts';

import type { AccountCredential, ProviderKeys } from '../vault/index.ts';

import type { Milliseconds, ModelCallOptions, PiModel } from './model-ref.ts';

import type { ServerAddress, ServerTransport } from './own-server.ts';

import type {
  CustomProvidersOptions,
  CustomProvider,
  CustomProviderRow,
  ProviderAccess,
  ProviderForm,
  CustomModelRow,
  KeyView,
  CustomChoice,
  CompatibleModel,
} from './custom-provider-types.ts';

import {
  customProvidersTransport,
  customProvidersDrop,
  customProvidersList,
} from './custom-provider-transport.ts';

import {
  parseFilter,
  checkKey,
  matchesFilter,
  checkName,
  checkModelId,
  TestFailure,
} from './custom-provider-validation.ts';

import type { ListedModel, CheckedAddress, ModelFilter } from './custom-provider-validation.ts';

import {
  customProvidersStore,
  customProvidersAddTyped,
  customProvidersRows,
  customProvidersKnows,
  customProvidersChoices,
  customProvidersPiModel,
  customProvidersResolverModel,
  customProvidersModelOf,
  customProvidersAssertRunnable,
  customProvidersStream,
} from './custom-provider-models.ts';

export type { ModelFilter } from './custom-provider-validation.ts';

export type { CustomProvider } from './custom-provider-types.ts';

export type { ProviderForm } from './custom-provider-types.ts';

export type { CustomProvidersOptions } from './custom-provider-types.ts';

export type { CustomChoice } from './custom-provider-types.ts';

export { NOT_AVAILABLE } from './custom-provider-identity.ts';

export { notOffered } from './custom-provider-identity.ts';

export { parseFilter } from './custom-provider-validation.ts';

export { matchesFilter } from './custom-provider-validation.ts';

export const MAX_PER_ACCOUNT = 5;

export const KEYLESS_KEY = 'ollama';

export class CustomProviders {
  declare db: DatabaseSync;
  declare keys: ProviderKeys;
  declare credentials: Credentials;
  declare now: () => Timestamp;
  declare timeoutMs: Milliseconds;
  declare tls: ConnectionOptions;
  declare transports: Map<string, ServerTransport>;
  declare listings: Map<string, { issued: number; committed: number }>;

  constructor({
    db,
    keys,
    credentials = new Credentials({ db, keys }),
    now = Date.now,
    timeoutMs = 10_000,
    tls = {},
  }: CustomProvidersOptions) {
    Object.assign(this, { db, keys, credentials, now, timeoutMs, tls });
    this.transports = new Map();
    this.listings = new Map();
    db.exec(`CREATE TABLE IF NOT EXISTS custom_providers (id TEXT PRIMARY KEY, account TEXT NOT NULL, name TEXT NOT NULL, baseUrl TEXT NOT NULL, reachVia TEXT,
        filter TEXT NOT NULL, fetched INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS custom_providers_account ON custom_providers(account);
      CREATE TABLE IF NOT EXISTS custom_provider_models (provider TEXT NOT NULL, model TEXT NOT NULL, enabled INTEGER NOT NULL, manual INTEGER NOT NULL, listed INTEGER NOT NULL,
        contextWindow INTEGER, vision INTEGER, updated INTEGER NOT NULL, PRIMARY KEY(provider, model));`);
  }

  has(provider: unknown): boolean {
    return isCustomProvider(provider) && !!this.provider(provider);
  }
  provider(id: unknown): CustomProvider | null {
    const row =
      typeof id === 'string'
        ? (this.db.prepare('SELECT * FROM custom_providers WHERE id=?').get(id) as
            | CustomProviderRow
            | undefined)
        : null;
    return row ? { ...row, filter: JSON.parse(row.filter) } : null;
  }
  own(account: string): CustomProvider[] {
    return (
      this.db
        .prepare('SELECT id FROM custom_providers WHERE account=? ORDER BY created, id')
        .all(account) as Pick<CustomProviderRow, 'id'>[]
    ).map((row) => this.provider(row.id)!);
  }

  access(account: unknown, id: string): ProviderAccess | null {
    const row = this.provider(id);
    if (!row || typeof account !== 'string') return null;
    const { credential, owner } = this.credentials.forAccount(account, id);
    if (
      !credential ||
      (row.account !== account &&
        !(owner === HOUSEHOLD_OWNER && row.account === this.credentials.owner))
    )
      return null;
    return { row, credential, via: owner };
  }
  usable(account: string): CustomProvider[] {
    const mine = this.own(account).filter((row) => this.access(account, row.id));
    if (account === this.credentials.owner) return mine;
    return [
      ...mine,
      ...this.own(this.credentials.owner).filter((row) => this.access(account, row.id)),
    ];
  }

  transport(config: ServerAddress): ServerTransport {
    return customProvidersTransport(this, config);
  }
  drop(config: ServerAddress | null | undefined): void {
    return customProvidersDrop(this, config);
  }

  list(
    config: ServerAddress,
    key: string | null,
  ): Promise<{ url: string; entries: ListedModel[] }> {
    return customProvidersList(this, config, key);
  }

  #config({ baseUrl, reachVia }: ProviderForm): CheckedAddress {
    const checkedBase = checkBaseUrl(baseUrl, 'OpenAI-compatible server', {
      keepVersion: true,
      example: 'gateway',
    });
    return { baseUrl: checkedBase, reachVia: checkReachVia(reachVia, checkedBase) };
  }

  async test({
    baseUrl,
    key,
    reachVia,
    filter,
  }: ProviderForm): Promise<{ url: string; count: number; models: string[] }> {
    const config = this.#config({ baseUrl, reachVia });
    const keep = parseFilter(filter);
    const { url, entries } = await this.list(config, checkKey(key));
    return {
      url,
      count: entries.length,
      models: entries.filter((entry) => matchesFilter(keep, entry.id)).map((entry) => entry.id),
    };
  }

  async create(account: string, input: ProviderForm) {
    if (!this.keys.available)
      throw new Error('Key storage needs the server secret (BETTER_AUTH_SECRET).');
    const name = checkName(input.name),
      key = checkKey(input.key),
      filter = parseFilter(input.filter),
      config = this.#config(input);
    if (this.own(account).length >= MAX_PER_ACCOUNT)
      throw new Error(
        `You can add at most ${MAX_PER_ACCOUNT} OpenAI-compatible providers. Remove one first.`,
      );
    if (this.own(account).some((row) => row.name.toLowerCase() === name.toLowerCase()))
      throw new Error(`You already have a provider named ${name}. Choose another name.`);
    const typed = Array.isArray(input.models) ? input.models.map(checkModelId) : [];
    let entries: ListedModel[];
    try {
      entries = (await this.list(config, key)).entries;
    } catch (error) {
      if (!(error instanceof TestFailure && error.notOffered && typed.length)) throw error;
      entries = [];
    }
    for (const id of typed)
      if (!matchesFilter(filter, id)) throw new Error(`${id} doesn’t match the model filter.`);
    const id = `${CUSTOM_PREFIX}${randomBytes(5).toString('hex')}`;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.own(account).length >= MAX_PER_ACCOUNT)
        throw new Error(
          `You can add at most ${MAX_PER_ACCOUNT} OpenAI-compatible providers. Remove one first.`,
        );
      if (this.own(account).some((row) => row.name.toLowerCase() === name.toLowerCase()))
        throw new Error(`You already have a provider named ${name}. Choose another name.`);
      this.db
        .prepare('INSERT INTO custom_providers VALUES (?,?,?,?,?,?,?,?,?)')
        .run(
          id,
          account,
          name,
          config.baseUrl,
          config.reachVia,
          JSON.stringify(filter),
          entries.length ? this.now() : null,
          this.now(),
          this.now(),
        );
      this.keys.set(account, id, key);
      this.store(id, filter, entries);
      for (const model of typed) this.addTyped(id, model);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.view(account, id);
  }

  async refresh(account: string, id: string) {
    const row = this.#owned(account, id);
    const key = this.keys.get(account, id);
    const record = this.listings.get(id) ?? { issued: 0, committed: 0 };
    this.listings.set(id, record);
    const ticket = ++record.issued;
    const { entries } = await this.list(row, key);
    if (ticket < record.committed) return this.view(account, id);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.#owned(account, id);
      this.db
        .prepare('UPDATE custom_providers SET fetched=?, updated=? WHERE id=?')
        .run(this.now(), this.now(), id);
      this.store(id, current.filter, entries);
      this.db.exec('COMMIT');
      record.committed = ticket;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.view(account, id);
  }
  #keyless(account: string, id: string): boolean {
    try {
      return this.keys.get(account, id) === KEYLESS_KEY;
    } catch {
      return false;
    }
  }
  #owned(account: string, id: string): CustomProvider {
    const row = this.provider(id);
    if (!row || row.account !== account) throw new Error('That provider isn’t on your account.');
    return row;
  }

  store(id: string, filter: ModelFilter, entries: ListedModel[]): void {
    return customProvidersStore(this, id, filter, entries);
  }
  addTyped(id: string, model: string): void {
    return customProvidersAddTyped(this, id, model);
  }
  addModel(account: string, id: string, model: unknown) {
    const row = this.#owned(account, id),
      name = checkModelId(model);
    if (!matchesFilter(row.filter, name))
      throw new Error(`${name} doesn’t match this provider’s model filter.`);
    this.addTyped(id, name);
    return this.view(account, id);
  }
  setModelEnabled(account: string, id: string, model: unknown, enabled: unknown) {
    const row = this.#owned(account, id);
    if (typeof model !== 'string' || !model || model.length > 200)
      throw new Error('Choose a model.');
    if (typeof enabled !== 'boolean') throw new Error('Say whether the model shows in pickers.');
    const found = this.db
      .prepare('SELECT 1 FROM custom_provider_models WHERE provider=? AND model=?')
      .get(id, model);
    if (!found || !matchesFilter(row.filter, model))
      throw new Error(
        `That model isn’t in ${row.name}’s list. Test the connection to refresh the list.`,
      );
    this.db
      .prepare(
        'UPDATE custom_provider_models SET enabled=?, updated=? WHERE provider=? AND model=?',
      )
      .run(enabled ? 1 : 0, this.now(), id, model);
    return this.view(account, id);
  }
  setFilter(account: string, id: string, filter: unknown) {
    this.#owned(account, id);
    this.db
      .prepare('UPDATE custom_providers SET filter=?, updated=? WHERE id=?')
      .run(JSON.stringify(parseFilter(filter)), this.now(), id);
    return this.view(account, id);
  }
  remove(account: string, id: string) {
    const row = this.#owned(account, id);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM custom_provider_models WHERE provider=?').run(id);
      this.db.prepare('DELETE FROM custom_providers WHERE id=?').run(id);
      this.db.prepare('DELETE FROM household_sharing_off WHERE service=?').run(id);
      this.keys.remove(account, id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.drop(row);
    return this.status(account);
  }

  rows(row: Pick<CustomProvider, 'id' | 'filter'>): CustomModelRow[] {
    return customProvidersRows(this, row);
  }
  knows(account: unknown, provider: string, model: unknown): boolean {
    return customProvidersKnows(this, account, provider, model);
  }

  view(account: string, id: string) {
    const row = this.provider(id)!;
    const mine = row.account === account;
    const key: KeyView = mine ? this.keys.status(account, id) : { connected: true };
    return {
      id,
      name: row.name,
      mine,
      filter: row.filter,
      fetched: row.fetched,
      ...(mine
        ? {
            baseUrl: row.baseUrl,
            reachVia: row.reachVia,
            keyless: this.#keyless(account, id),
            key: key.connected
              ? { last4: key.last4, readable: key.readable, updated: key.updated }
              : null,
            ...(account === WORKSPACE_OWNER
              ? { householdCanUse: this.credentials.shared(id) }
              : {}),
          }
        : { household: true }),
      models: this.rows(row).map((model) => ({
        id: model.model,
        enabled: model.enabled === 1,
        manual: model.manual === 1,
        contextWindow: model.contextWindow,
        vision: model.vision === 1,
      })),
    };
  }
  status(account: string) {
    return {
      providers: this.usable(account).map((row) => this.view(account, row.id)),
      limit: MAX_PER_ACCOUNT,
      storage: this.keys.available,
    };
  }

  choices(account: string): CustomChoice[] {
    return customProvidersChoices(this, account);
  }
  nameOf(account: unknown, provider: string): string | null {
    return this.access(account, provider)?.row.name ?? null;
  }
  via(account: unknown, provider: string): AccountCredential['owner'] | null {
    return this.access(account, provider)?.via ?? null;
  }

  piModel(provider: string, model: string, account: unknown): CompatibleModel | undefined {
    return customProvidersPiModel(this, provider, model, account);
  }
  resolverModel(provider: string, model: string): CompatibleModel | undefined {
    return customProvidersResolverModel(this, provider, model);
  }
  modelOf(
    provider: string,
    id: unknown,
    row: CustomModelRow | undefined,
  ): CompatibleModel | undefined {
    return customProvidersModelOf(provider, id, row);
  }

  assertRunnable(account: unknown, provider: string, model: string): void {
    return customProvidersAssertRunnable(this, account, provider, model);
  }

  stream(
    account: unknown,
    model: PiModel,
    context: Context,
    options: ModelCallOptions = {},
  ): AssistantMessageEventStream {
    return customProvidersStream(this, account, model, context, options);
  }

  async close(): Promise<void> {
    await Promise.all([...this.transports.values()].map((t) => t.close()));
    this.transports.clear();
  }
}
