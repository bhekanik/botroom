import { UserRefusal } from '../access/index.ts';

import { lazyStream, normalizeContext } from '@earendil-works/pi-ai';

import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';

import type { AssistantMessageEventStream, Context } from '@earendil-works/pi-ai';

import type { ModelCallOptions, PiModel } from './model-ref.ts';

import type { CustomProviders } from './custom-providers.ts';

import { matchesFilter, MODEL_ID, DEFAULT_CONTEXT } from './custom-provider-validation.ts';

import type { ModelFilter, ListedModel } from './custom-provider-validation.ts';

import type {
  CustomModelRow,
  CustomProvider,
  CustomChoice,
  CompatibleModel,
} from './custom-provider-types.ts';

import { NEW_SHOWN_LIMIT, NOT_AVAILABLE, notOffered } from './custom-provider-identity.ts';

export function customProvidersStore(
  customProviders: Pick<CustomProviders, 'now' | 'db'>,
  id: string,
  filter: ModelFilter,
  entries: ListedModel[],
): void {
  const now = customProviders.now();
  customProviders.db
    .prepare('UPDATE custom_provider_models SET listed=0 WHERE provider=? AND manual=0')
    .run(id);
  const existing = new Map(
    (
      customProviders.db
        .prepare('SELECT model, enabled FROM custom_provider_models WHERE provider=?')
        .all(id) as Pick<CustomModelRow, 'model' | 'enabled'>[]
    ).map((row): [string, number] => [row.model, row.enabled]),
  );
  const bit = (value: boolean | null | undefined) =>
    value === null || value === undefined ? null : value ? 1 : 0;
  const initialImport = existing.size === 0;
  const startShown =
    entries.filter((entry) => matchesFilter(filter, entry.id) && !existing.has(entry.id)).length <=
    NEW_SHOWN_LIMIT;
  let autoEnabled = 0;
  for (const entry of entries) {
    let enabled: number;
    if (existing.has(entry.id)) {
      enabled = existing.get(entry.id)!;
    } else if (startShown) {
      enabled = 1;
    } else if (initialImport && matchesFilter(filter, entry.id) && autoEnabled < NEW_SHOWN_LIMIT) {
      enabled = 1;
      autoEnabled++;
    } else {
      enabled = 0;
    }
    customProviders.db
      .prepare(`INSERT INTO custom_provider_models VALUES (?,?,?,0,1,?,?,?) ON CONFLICT(provider, model) DO UPDATE SET
        listed=1, contextWindow=COALESCE(excluded.contextWindow, custom_provider_models.contextWindow), vision=COALESCE(excluded.vision, custom_provider_models.vision), updated=excluded.updated`)
      .run(id, entry.id, enabled, entry.contextWindow, bit(entry.vision), now);
  }
  customProviders.db
    .prepare('DELETE FROM custom_provider_models WHERE provider=? AND manual=0 AND listed=0')
    .run(id);
}

export function customProvidersAddTyped(
  customProviders: Pick<CustomProviders, 'db' | 'now'>,
  id: string,
  model: string,
): void {
  customProviders.db
    .prepare(
      'INSERT INTO custom_provider_models VALUES (?,?,1,1,1,NULL,NULL,?) ON CONFLICT(provider, model) DO UPDATE SET manual=1, enabled=1, listed=1, updated=excluded.updated',
    )
    .run(id, model, customProviders.now());
}

export function customProvidersRows(
  customProviders: Pick<CustomProviders, 'db'>,
  row: Pick<CustomProvider, 'id' | 'filter'>,
): CustomModelRow[] {
  return (
    customProviders.db
      .prepare('SELECT * FROM custom_provider_models WHERE provider=? AND listed=1 ORDER BY model')
      .all(row.id) as CustomModelRow[]
  ).filter((model) => matchesFilter(row.filter, model.model));
}

export function customProvidersKnows(
  customProviders: Pick<CustomProviders, 'access' | 'rows'>,
  account: unknown,
  provider: string,
  model: unknown,
): boolean {
  const access = customProviders.access(account, provider);
  return (
    !!access &&
    typeof model === 'string' &&
    customProviders.rows(access.row).some((row) => row.model === model && row.enabled === 1)
  );
}

export function customProvidersChoices(
  customProviders: Pick<CustomProviders, 'usable' | 'rows'>,
  account: string,
): CustomChoice[] {
  return customProviders.usable(account).flatMap((row) =>
    customProviders
      .rows(row)
      .filter((model) => model.enabled === 1)
      .map((model) => ({
        provider: row.id,
        id: model.model,
        name: model.model,
        group: row.name,
        input: model.vision === 1 ? ['text', 'image'] : ['text'],
        payPerUse: false,
        custom: true,
        tools: true,
        ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
      })),
  );
}

export function customProvidersPiModel(
  customProviders: Pick<CustomProviders, 'knows' | 'modelOf' | 'db'>,
  provider: string,
  model: string,
  account: unknown,
): CompatibleModel | undefined {
  if (!customProviders.knows(account, provider, model)) return undefined;
  return customProviders.modelOf(
    provider,
    model,
    customProviders.db
      .prepare('SELECT * FROM custom_provider_models WHERE provider=? AND model=?')
      .get(provider, model) as CustomModelRow | undefined,
  );
}

export function customProvidersResolverModel(
  customProviders: Pick<CustomProviders, 'provider' | 'modelOf' | 'db'>,
  provider: string,
  model: string,
): CompatibleModel | undefined {
  return customProviders.provider(provider)
    ? customProviders.modelOf(
        provider,
        model,
        customProviders.db
          .prepare('SELECT * FROM custom_provider_models WHERE provider=? AND model=?')
          .get(provider, model) as CustomModelRow | undefined,
      )
    : undefined;
}

const REASONING_MODEL =
  /(?:^|[/:-])(?:o[134](?:$|[-.])|gpt-[56]|deepseek-(?:r1|v[34])|qwq|r1(?:$|[-.])|claude-(?:3\.7|4|sonnet-4|opus-4)|gemini-(?:2\.5|3)|grok-[34])|reason|think/i;

export function customProvidersModelOf(
  provider: string,
  id: unknown,
  row: CustomModelRow | undefined,
): CompatibleModel | undefined {
  if (typeof id !== 'string' || !MODEL_ID.test(id) || !row) return undefined;
  const contextWindow = row.contextWindow ?? DEFAULT_CONTEXT;
  const reasoning = REASONING_MODEL.test(id);
  return {
    provider,
    id,
    name: id,
    api: 'openai-completions',
    baseUrl: 'http://custom-provider.invalid/v1',
    reasoning,
    input: row.vision === 1 ? ['text', 'image'] : ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens: Math.max(1024, Math.min(32_768, Math.floor(contextWindow / 4))),
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: reasoning,
      supportsUsageInStreaming: true,
      maxTokensField: 'max_tokens',
      supportsStrictMode: false,
    },
  };
}

export function customProvidersAssertRunnable(
  customProviders: Pick<CustomProviders, 'access' | 'knows'>,
  account: unknown,
  provider: string,
  model: string,
): void {
  const access = customProviders.access(account, provider);
  if (!access) throw new UserRefusal(NOT_AVAILABLE);
  if (!customProviders.knows(account, provider, model))
    throw new UserRefusal(notOffered(access.row.name, model));
  access.credential.get();
}

export function customProvidersStream(
  customProviders: Pick<CustomProviders, 'access' | 'knows' | 'piModel' | 'transport'>,
  account: unknown,
  model: PiModel,
  context: Context,
  options: ModelCallOptions = {},
): AssistantMessageEventStream {
  return lazyStream(model, async () => {
    const access = customProviders.access(account, model.provider);
    if (!access) throw new UserRefusal(NOT_AVAILABLE);
    if (!customProviders.knows(account, model.provider, model.id))
      throw new UserRefusal(notOffered(access.row.name, model.id));
    const apiKey = access.credential.get()!;
    const request = {
      ...customProviders.piModel(model.provider, model.id, account),
      baseUrl: access.row.baseUrl,
    } as CompatibleModel;
    const transport = customProviders.transport(access.row);
    const { apiKey: _ignored, ...rest } = options;
    return openAICompletionsApi().streamSimple(request, normalizeContext(context), {
      ...rest,
      apiKey,
      fetch: (url, init) => transport.fetch(url, init),
    });
  });
}
