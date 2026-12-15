import { createTransport, explainFailure } from './own-server.ts';

import type { ServerAddress, ServerTransport } from './own-server.ts';

import type { CustomProviders } from './custom-providers.ts';

import { TestFailure, entryOf } from './custom-provider-validation.ts';

import type { ListedModel } from './custom-provider-validation.ts';

export const MAX_MODELS = 1000;

export function customProvidersTransport(
  customProviders: Pick<CustomProviders, 'transports' | 'tls'>,
  config: ServerAddress,
): ServerTransport {
  const key = `${config.baseUrl}\0${config.reachVia ?? ''}`;
  let transport = customProviders.transports.get(key);
  if (!transport) {
    transport = createTransport({ ...config, tls: customProviders.tls });
    customProviders.transports.set(key, transport);
  }
  return transport;
}

export function customProvidersDrop(
  customProviders: Pick<CustomProviders, 'db' | 'transports'>,
  config: ServerAddress | null | undefined,
): void {
  if (!config) return;
  if (
    customProviders.db
      .prepare(
        "SELECT 1 FROM custom_providers WHERE baseUrl=? AND COALESCE(reachVia, '')=? LIMIT 1",
      )
      .get(config.baseUrl, config.reachVia ?? '')
  )
    return;
  const key = `${config.baseUrl}\0${config.reachVia ?? ''}`;
  void customProviders.transports.get(key)?.close();
  customProviders.transports.delete(key);
}

export async function customProvidersList(
  customProviders: Pick<CustomProviders, 'tls' | 'timeoutMs'>,
  config: ServerAddress,
  key: string | null,
): Promise<{ url: string; entries: ListedModel[] }> {
  const url = `${config.baseUrl}/models`;
  const transport = createTransport({ ...config, tls: customProviders.tls });
  try {
    let response: Response;
    try {
      response = await transport.fetch(url, {
        headers: { accept: 'application/json', authorization: `Bearer ${key}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(customProviders.timeoutMs),
      });
    } catch (error) {
      throw new TestFailure(
        `${explainFailure({ error, baseUrl: config.baseUrl, reachVia: config.reachVia, path: '/models', subject: 'an OpenAI-compatible server' })} Tried ${url}.`,
      );
    }
    if (response.status === 401 || response.status === 403)
      throw new TestFailure(`The server refused the API key. Check the key. Tried ${url}.`);
    if (response.status === 404)
      throw new TestFailure(
        `Nothing at ${url}, so the models can’t be read from the server. Add the model ids by hand.`,
        { notOffered: true },
      );
    if (!response.ok)
      throw new TestFailure(
        `${explainFailure({ response, baseUrl: config.baseUrl, path: '/models', subject: 'an OpenAI-compatible server' }) ?? `The server answered ${response.status}.`} Tried ${url}.`,
      );
    let body: { data?: unknown } | null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!body || typeof body !== 'object' || !Array.isArray(body.data))
      throw new TestFailure(
        `${url} answered, but not with an OpenAI model list ({"data": [...]}). Check the address.`,
      );
    const seen = new Set<string>(),
      entries: ListedModel[] = [];
    for (const raw of body.data.slice(0, MAX_MODELS)) {
      const entry = entryOf(raw);
      if (entry && !seen.has(entry.id)) {
        seen.add(entry.id);
        entries.push(entry);
      }
    }
    return { url, entries };
  } finally {
    await transport.close();
  }
}
