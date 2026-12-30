import { createTransport, explainFailure } from '../models/index.ts';
import type { SpendHoldHandle } from '../spend/index.ts';
import type { AccountCredential } from '../vault/index.ts';
import { BASES, GATEWAY } from './speech-adapters.ts';
import type { AdapterContext, CallInit } from './speech-adapters.ts';
import { VoiceError } from './speech-errors.ts';
import { chainStep, defaultChain, healthAfter } from './speech-lifecycle.ts';
import type { ServerHealth } from './speech-lifecycle.ts';
import { ALL_PROVIDERS, credentialLabel, providerSpec } from './speech-registry.ts';
import type { ProviderConfig, ProviderSpec, SpeechKind } from './speech-registry.ts';
import type { Voice } from './voice.ts';

type ServerAddress = { baseUrl: string; reachVia: string | null };
type Diagnosis = { state: ServerHealth; message: string | null };
export type HealthEntry = {
  state: ServerHealth | 'unknown';
  checked: number;
  inflight?: Promise<void>;
};
export type Prepared = {
  config: ProviderConfig;
  key: string | null;
  keyId: string | null;
  via?: AccountCredential['owner'];
};
export type BrowserVoice = { browser: true; reason: string | null };
type FailureFacts = Parameters<typeof explainFailure>[0];
export type Transport = ReturnType<typeof createTransport>;
async function plainBody(init: CallInit): Promise<CallInit> {
  if (!(init.body instanceof FormData)) return init;
  const encoded = new Request('http://multipart.invalid/', { method: 'POST', body: init.body });
  return {
    ...init,
    body: Buffer.from(await encoded.arrayBuffer()),
    headers: { ...init.headers, 'content-type': encoded.headers.get('content-type')! },
  };
}
export const label = (spec: ProviderSpec) => (spec.selfHosted ? 'Your speech server' : spec.label);

export function transport(voice: Voice, config: ServerAddress): Transport {
  const key = `${config.baseUrl}\0${config.reachVia ?? ''}`;
  let transport = voice.transports.get(key);
  if (!transport) {
    transport = createTransport({
      ...config,
      tls: { ...voice.tls, timeout: voice.connectTimeoutMs },
    });
    voice.transports.set(key, transport);
  }
  return transport;
}

export async function diagnose(
  voice: Voice,
  config: ServerAddress,
  token?: string | null,
): Promise<Diagnosis> {
  const base = {
    baseUrl: config.baseUrl,
    reachVia: config.reachVia,
    path: '/health',
    subject: 'the speech server',
  };
  try {
    const response = await voice.transport(config).fetch(`${config.baseUrl}/health`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(voice.probeTimeoutMs),
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    await response.body?.cancel().catch(() => {});
    if (GATEWAY.has(response.status))
      return {
        state: 'offline',
        message:
          'The server answered, but the speech server behind it didn’t. It may be asleep or offline.',
      };
    if (response.status !== 404 && response.status >= 300 && response.status < 500)
      return {
        state: 'offline',
        message:
          explainFailure({ ...base, response } as FailureFacts) ??
          `The server answered ${response.status}.`,
      };
    return { state: 'online', message: null };
  } catch (error) {
    return { state: 'offline', message: explainFailure({ ...base, error } as FailureFacts) };
  }
}

export async function reachable(
  voice: Voice,
  config: ServerAddress,
  token?: string | null,
): Promise<ServerHealth> {
  return (await voice.diagnose(config, token)).state;
}

export async function probe(
  voice: Voice,
  account: string,
  { waitMs = voice.probeTimeoutMs }: { waitMs?: number } = {},
): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (const spec of ALL_PROVIDERS.filter((item) => item.selfHosted)) {
    const config = voice.providerConfig(account, spec.id);
    if (!config.baseUrl) continue;
    const slot = `${account}\0${spec.id}`,
      entry = voice.health.get(slot);
    if (entry?.inflight) {
      jobs.push(entry.inflight);
      continue;
    }
    if (entry && voice.now() - entry.checked < voice.healthTtlMs) continue;
    let token = null;
    try {
      token = voice.optionalKey(account, spec);
    } catch {}
    const run = voice
      .reachable({ baseUrl: config.baseUrl, reachVia: config.reachVia || null }, token)
      .then((state) => {
        voice.health.set(slot, { state, checked: voice.now() });
      });
    voice.health.set(slot, { ...(entry ?? { state: 'unknown', checked: 0 }), inflight: run });
    jobs.push(run);
  }
  if (jobs.length)
    await Promise.race([
      Promise.all(jobs),
      new Promise((resolve) => setTimeout(resolve, waitMs).unref()),
    ]);
}

export function mark(voice: Voice, account: string, spec: ProviderSpec, state: ServerHealth): void {
  if (spec.selfHosted) voice.health.set(`${account}\0${spec.id}`, { state, checked: voice.now() });
}

export function context(
  voice: Voice,
  account: string,
  spec: ProviderSpec,
  { key, keyId, config }: Prepared,
  hold: SpendHoldHandle | null = null,
  signal?: AbortSignal | null,
): AdapterContext {
  const settings = voice.settings(account);
  const fetchVia = spec.selfHosted
    ? (voice.transport({ baseUrl: config.baseUrl!, reachVia: config.reachVia || null })
        .fetch as unknown as typeof globalThis.fetch)
    : voice.fetchImpl;
  const call = async (url: string, init: CallInit, billable: boolean) => {
    try {
      signal?.throwIfAborted();
      const body = spec.selfHosted ? await plainBody(init) : init;
      const requestSignal = AbortSignal.any([
        AbortSignal.timeout(voice.timeoutMs),
        ...([signal, init.signal].filter(Boolean) as AbortSignal[]),
      ]);
      requestSignal.throwIfAborted();
      const request: RequestInit = {
        ...body,
        redirect: spec.selfHosted ? 'manual' : 'error',
        signal: requestSignal,
      };
      const fetch = billable && hold ? hold.fetch(fetchVia) : fetchVia;
      return await fetch(url, request);
    } catch (error) {
      signal?.throwIfAborted();
      voice.mark(account, spec, healthAfter({ unreachable: true }));
      throw voice.unreachable(spec, error, config);
    }
  };
  return {
    key,
    keyId,
    config,
    signal,
    language: settings.language,
    now: voice.now,
    cache: voice.tokens,
    base: (name: string) =>
      voice.endpoints[name] ?? (BASES as Readonly<Record<string, string>>)[name],
    call: (url, init) => call(url, init, true),
    authorize: (url, init) => call(url, init, false),
    fail: async (response) => {
      await response.body?.cancel().catch(() => {});
      if (spec.selfHosted) voice.mark(account, spec, healthAfter({ status: response.status }));
      return voice.failure(spec, response);
    },
  } as AdapterContext;
}

export function failure(voice: Voice, spec: ProviderSpec, response: Response): VoiceError {
  const name = label(spec),
    s = response.status;
  if (spec.selfHosted && ((s >= 300 && s < 400) || s === 404)) {
    let url;
    try {
      url = new URL(response.url);
    } catch {
      url = new URL('http://localhost/');
    }
    return new VoiceError(
      explainFailure({
        response,
        baseUrl: url.origin,
        path: url.pathname,
        subject: 'the speech server',
      } as FailureFacts)!,
      { status: 502, code: 'provider_error' },
    );
  }
  if (s === 401 || s === 403)
    return new VoiceError(
      spec.selfHosted
        ? 'Your speech server didn’t accept your token. Replace it in Settings → Tools → Voice.'
        : `${name} didn’t accept your key. Replace it in Settings → Tools → Voice.`,
      { status: 424, code: 'bad_key' },
    );
  if (s === 402)
    return new VoiceError(`${name} says your account is out of credit.`, {
      status: 424,
      code: 'no_credit',
    });
  if (s === 413)
    return new VoiceError('That recording is too long for the provider.', {
      status: 413,
      code: 'too_large',
    });
  if (s === 429)
    return new VoiceError(`${name} is rate limiting your key. Try again in a moment.`, {
      status: 429,
      code: 'rate_limited',
    });
  if (spec.selfHosted && GATEWAY.has(s))
    return new VoiceError('Your speech server isn’t answering. It may be asleep or offline.', {
      status: 502,
      code: 'provider_unreachable',
    });
  return new VoiceError(`${name} couldn’t handle that (status ${s}).`, {
    status: 502,
    code: 'provider_error',
  });
}

export function selfHostedProblem(voice: Voice, error: unknown, config?: ProviderConfig): string {
  const specific = explainFailure({
    error,
    baseUrl: config?.baseUrl ?? 'http://localhost',
    reachVia: config?.reachVia,
    path: '/',
    subject: 'the speech server',
  } as FailureFacts)!;
  return /^(The server’s certificate|Couldn’t find)/.test(specific)
    ? specific
    : 'Your speech server isn’t answering. It may be asleep or offline.';
}

export function unreachable(
  voice: Voice,
  spec: ProviderSpec,
  error: unknown,
  config?: ProviderConfig,
): VoiceError {
  const name = label(spec);
  return error instanceof VoiceError
    ? error
    : (error as { name?: unknown } | null | undefined)?.name === 'TimeoutError' ||
        (error as { name?: unknown } | null | undefined)?.name === 'AbortError'
      ? new VoiceError(`${name} took too long. Try a shorter recording.`, {
          status: 504,
          code: 'timeout',
        })
      : new VoiceError(
          spec.selfHosted
            ? voice.selfHostedProblem(error, config)
            : `Couldn’t reach ${name}. Try again.`,
          { status: 502, code: 'provider_unreachable' },
        );
}

export function prepare(voice: Voice, account: string, spec: ProviderSpec): Prepared {
  const config = voice.providerConfig(account, spec.id);
  if (spec.selfHosted) {
    if (!config.baseUrl)
      throw new VoiceError('Set up your speech server in Settings → Tools → Voice first.', {
        status: 409,
        code: 'missing_key',
      });
    let key = null;
    try {
      key = voice.optionalKey(account, spec);
    } catch (error) {
      throw new VoiceError((error as Error).message, { status: 409, code: 'missing_key' });
    }
    return { config, key, keyId: voice.keys.keyId(account, spec.credential) ?? '' };
  }
  const { credential, owner: via } = voice.credentials.forAccount(account, spec.credential!);
  let key;
  try {
    key = credential?.get();
  } catch (error) {
    throw new VoiceError((error as Error).message, { status: 409, code: 'missing_key' });
  }
  if (!key)
    throw new VoiceError(
      `Add your ${credentialLabel(spec.credential)} in Settings → Tools → Voice first.`,
      { status: 409, code: 'missing_key' },
    );
  return { config, key, keyId: credential!.keyId, via };
}

export function chain(
  voice: Voice,
  account: string,
  kind: SpeechKind,
  only?: string | null,
): string[] {
  if (only) {
    const spec = typeof only === 'string' ? providerSpec(only) : null;
    if (!spec || spec.kind !== kind) throw new VoiceError('Unknown speech provider.');
    return [spec.id];
  }
  const s = voice.settings(account);
  const [first, second] =
    kind === 'tts' ? [s.ttsEngine, s.ttsFallback] : [s.sttProvider, s.sttFallback];
  return defaultChain(kind, { first, second }, providerSpec(first)?.selfHosted === true);
}

export async function runChain<Result>(
  voice: Voice,
  ids: string[],
  attempt: (spec: ProviderSpec, signal?: AbortSignal | null) => Promise<Result>,
  signal?: AbortSignal | null,
  fallbackAfterMs?: number,
): Promise<Result | BrowserVoice> {
  let first: VoiceError | null = null;
  const failures: string[] = [];
  for (const [index, id] of ids.entries()) {
    signal?.throwIfAborted();
    if (id === 'browser') return { browser: true, reason: first?.message ?? null };
    const spec = providerSpec(id)!;
    const next = ids[index + 1];
    const patience =
      fallbackAfterMs !== undefined && next && next !== 'browser'
        ? AbortSignal.timeout(fallbackAfterMs)
        : null;
    const attemptSignal = patience
      ? AbortSignal.any(signal ? [signal, patience] : [patience])
      : signal;
    try {
      const result = await attempt(spec, attemptSignal);
      signal?.throwIfAborted();
      return result;
    } catch (caught) {
      signal?.throwIfAborted();
      const error = patience?.aborted ? voice.unreachable(spec, caught) : caught;
      if (
        chainStep({
          aborted: false,
          isVoiceError: error instanceof VoiceError,
          code: (error as VoiceError).code,
        }) !== 'next'
      )
        throw error;
      first ??= error as VoiceError;
      failures.push(`${spec.label}: ${(error as VoiceError).message}`);
    }
  }
  if (first) first.failures = failures;
  throw first;
}
