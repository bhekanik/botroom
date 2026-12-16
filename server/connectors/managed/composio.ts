import { z } from 'zod';
import { ApplicationFailure } from '../../access/index.ts';
import { COMPOSIO_HOST } from './catalog.ts';
import {
  GOOGLE_ACCOUNT,
  googleAuthorization,
  GoogleGrant,
  type GoogleOAuthClient,
  type GoogleServiceName,
} from './google-account.ts';

export type RemoteState = 'pending' | 'ready' | 'needs_reconnect';
export interface AppBroker {
  link(
    toolkit: string,
    userId: string,
    services?: readonly GoogleServiceName[],
  ): Promise<{ url: string; remote: string; expiresAt: number }>;
  status(remote: string, toolkit: string): Promise<RemoteState>;
  googleGrant(remote: string, userId: string): Promise<z.output<typeof GoogleGrant>>;
  execute(
    slug: string,
    remote: string,
    userId: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown>;
  send(
    slug: string,
    remote: string,
    userId: string,
    args: Record<string, unknown>,
  ): Promise<unknown>;
  remove(remote: string): Promise<void>;
  usage(from: number, to: number): Promise<number>;
  upsertTrigger?(input: {
    slug: string;
    connectedAccountId: string;
    userId: string;
    triggerConfig?: Record<string, unknown>;
  }): Promise<{ triggerId: string; status: string }>;
  setTriggerEnabled?(triggerId: string, enabled: boolean): Promise<void>;
  deleteTrigger?(triggerId: string): Promise<void>;
}

export const brokerFailure = (reason = 'provider_unavailable') =>
  new ApplicationFailure(
    'unavailable',
    reason === 'rate_limited'
      ? 'The connection service is busy. Try again in a minute.'
      : reason === 'permission_missing'
        ? 'The connected account does not have permission for this request. Reauthorize the account or check access settings on the provider.'
        : reason === 'tool_failed'
          ? 'The app did not return a result for this request. Check the details and try again.'
          : reason === 'outcome_unknown'
            ? 'The connection service did not confirm this change, so it may or may not have been made.'
            : 'The connection service did not answer. Try again later.',
    'not_accepted',
    reason,
  );

const RATE_LIMIT_RE = /\brate limit\b/i;
const PERMISSION_RE =
  /\b(?:403|forbidden|insufficient[_ ]scope|insufficient permissions?|resource not accessible|oauth app access restrictions?|missing [a-z0-9_:-]+ permission|lacks? [a-z0-9_:-]+ scope|requires? [a-z0-9_:-]+ scope)\b/i;

function nestedStatus(value: unknown, depth = 2): number | null {
  if (!value || typeof value !== 'object' || depth < 0) return null;
  const record = value as Record<string, unknown>;
  for (const key of ['status', 'status_code', 'statusCode']) {
    if (typeof record[key] === 'number' && Number.isInteger(record[key])) return record[key];
  }
  for (const key of ['response_data', 'response', 'error', 'data']) {
    const found = nestedStatus(record[key], depth - 1);
    if (found !== null) return found;
  }
  return null;
}

function nestedMessages(value: unknown, depth = 2): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object' || depth < 0) return [];
  const record = value as Record<string, unknown>;
  const out: string[] = [];
  for (const key of ['message', 'error', 'detail', 'response_data', 'response', 'data']) {
    out.push(...nestedMessages(record[key], depth - 1));
  }
  return out;
}

const DETERMINISTIC_WRITE_REFUSAL_RE =
  /\b(?:400|404|409|422|bad request|invalid[_ ]argument|invalid value|validation error|not found|fromgmail|cannot modify|read[- ]only|immutable|required field|missing required)\b/i;

function classifyToolFailure(result: { data?: unknown; error?: unknown }) {
  const text = [...nestedMessages(result.error), ...nestedMessages(result.data)].join(' ');
  if (RATE_LIMIT_RE.test(text)) return 'rate_limited';
  if (nestedStatus(result.data) === 403 || nestedStatus(result.error) === 403)
    return 'permission_missing';
  if (PERMISSION_RE.test(text)) return 'permission_missing';
  return 'tool_failed';
}

function classifyWriteFailure(result: { data?: unknown; error?: unknown }) {
  const status = nestedStatus(result.data) ?? nestedStatus(result.error);
  const text = [...nestedMessages(result.error), ...nestedMessages(result.data)].join(' ');
  if (status === 429 || RATE_LIMIT_RE.test(text)) return 'rate_limited';
  if (status === 403 || PERMISSION_RE.test(text)) return 'permission_missing';
  if (
    (status !== null && status >= 400 && status < 500) ||
    DETERMINISTIC_WRITE_REFUSAL_RE.test(text)
  )
    return 'tool_failed';
  return 'outcome_unknown';
}

const BASE = `https://${COMPOSIO_HOST}/api/v3.1`;
const SEND_TIMEOUT_MS = 120_000;
const MAX_BYTES = 1 << 20;
const Status = z.object({
  status: z.string(),
  is_disabled: z.boolean().optional(),
  toolkit: z.object({ slug: z.string() }),
});

const AuthConfig = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  status: z.string().optional(),
  is_composio_managed: z.boolean().optional(),
  toolkit: z.object({ slug: z.string() }),
  auth_scheme: z.string().optional(),
  credentials: z.unknown().optional(),
});
const GoogleConfigCredentials = z.object({ client_id: z.string(), scopes: z.array(z.string()) });

function matchesGoogle(
  config: z.infer<typeof AuthConfig>,
  requested: ReturnType<typeof googleAuthorization>,
) {
  if (
    config.toolkit.slug !== GOOGLE_ACCOUNT ||
    config.name !== requested.name ||
    config.status !== 'ENABLED' ||
    config.is_composio_managed !== false ||
    config.auth_scheme !== requested.authScheme
  )
    return false;
  const credentials = GoogleConfigCredentials.safeParse(config.credentials);
  if (!credentials.success || credentials.data.client_id !== requested.credentials.client_id)
    return false;
  const actual = new Set(credentials.data.scopes),
    expected = requested.credentials.scopes.split(',');
  return actual.size === expected.length && expected.every((scope) => actual.has(scope));
}

export class ComposioClient implements AppBroker {
  private readonly key: string;
  private readonly fetch: typeof fetch;
  private readonly configs = new Map<string, Promise<string>>();
  private readonly googleClient?: GoogleOAuthClient;
  constructor(options: { key: string; fetch?: typeof fetch; googleClient?: GoogleOAuthClient }) {
    this.key = options.key;
    this.fetch = options.fetch ?? fetch;
    this.googleClient = options.googleClient;
  }

  private async request(
    path: string,
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
    send = false,
  ): Promise<unknown> {
    signal?.throwIfAborted();
    const unknown = (reason: string) => brokerFailure(send ? 'outcome_unknown' : reason);
    let response: Response;
    try {
      response = await this.fetch(`${BASE}${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.any([
          AbortSignal.timeout(send ? SEND_TIMEOUT_MS : 30_000),
          ...(signal ? [signal] : []),
        ]),
        headers: {
          'x-api-key': this.key,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      signal?.throwIfAborted();
      throw unknown('provider_unavailable');
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status >= 500) throw unknown('provider_unavailable');
      throw brokerFailure(
        response.status === 429
          ? 'rate_limited'
          : response.status === 404 || response.status === 410
            ? 'not_found'
            : 'provider_unavailable',
      );
    }
    const reader = response.body?.getReader();
    if (!reader) throw unknown('schema_changed');
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > MAX_BYTES) {
          await reader.cancel();
          throw unknown('too_large');
        }
        chunks.push(part.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      signal?.throwIfAborted();
      throw error instanceof ApplicationFailure ? error : unknown('schema_changed');
    } finally {
      reader.releaseLock();
    }
  }
  private parse<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw brokerFailure('schema_changed');
    return parsed.data;
  }
  private async resolveConfig(
    toolkit: string,
    google?: ReturnType<typeof googleAuthorization>,
  ): Promise<string> {
    const query = new URLSearchParams({
      toolkit_slug: toolkit,
      is_composio_managed: String(!google),
      limit: '100',
    });
    if (google) query.set('search', google.name);
    const found = this.parse(
      z.object({ items: z.array(AuthConfig) }),
      await this.request(`/auth_configs?${query}`),
    );
    const usable = google
      ? found.items.find((item) => matchesGoogle(item, google))
      : found.items.find(
          (item) =>
            item.toolkit.slug === toolkit &&
            item.is_composio_managed !== false &&
            item.status !== 'DISABLED',
        );
    if (usable) return usable.id;
    const created = this.parse(
      z.object({ auth_config: z.object({ id: z.string().min(1) }) }),
      await this.request('/auth_configs', 'POST', {
        toolkit: { slug: toolkit },
        auth_config: google ?? { type: 'use_composio_managed_auth' },
      }),
    ).auth_config;
    if (google) {
      const detail = this.parse(
        AuthConfig,
        await this.request(`/auth_configs/${encodeURIComponent(created.id)}`),
      );
      if (detail.id !== created.id || !matchesGoogle(detail, google))
        throw brokerFailure('schema_changed');
    }
    return created.id;
  }
  private authConfig(toolkit: string, services?: readonly GoogleServiceName[]): Promise<string> {
    let google: ReturnType<typeof googleAuthorization> | undefined;
    if (toolkit === GOOGLE_ACCOUNT) {
      if (!services?.length) throw brokerFailure('schema_changed');
      if (!this.googleClient)
        throw new ApplicationFailure(
          'unavailable',
          'Google sign-in is not set up on this server.',
          'not_accepted',
          'not_configured',
        );
      google = googleAuthorization(services, this.googleClient);
    }
    const key = google?.name ?? toolkit;
    let config = this.configs.get(key);
    if (!config) {
      config = this.resolveConfig(toolkit, google);
      this.configs.set(key, config);
      const forget = () => {
        this.configs.delete(key);
      };
      config.then(google ? forget : undefined, forget);
    }
    return config;
  }
  async link(toolkit: string, userId: string, services?: readonly GoogleServiceName[]) {
    const result = this.parse(
      z.object({
        redirect_url: z.string(),
        expires_at: z.string(),
        connected_account_id: z.string().min(1).max(200),
      }),
      await this.request('/connected_accounts/link', 'POST', {
        auth_config_id: await this.authConfig(toolkit, services),
        user_id: userId,
      }),
    );
    const url = URL.parse(result.redirect_url),
      expiresAt = Date.parse(result.expires_at);
    if (
      !url ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !Number.isFinite(expiresAt)
    )
      throw brokerFailure('schema_changed');
    return { url: url.href, remote: result.connected_account_id, expiresAt };
  }
  async status(remote: string, toolkit: string): Promise<RemoteState> {
    const account = this.parse(
      Status,
      await this.request(`/connected_accounts/${encodeURIComponent(remote)}`),
    );
    if (account.toolkit.slug !== toolkit) throw brokerFailure('schema_changed');
    if (account.status === 'ACTIVE' && account.is_disabled !== true) return 'ready';
    return ['INITIALIZING', 'INITIATED'].includes(account.status) ? 'pending' : 'needs_reconnect';
  }
  async googleGrant(remote: string, userId: string) {
    const reply = this.parse(
      z.object({ status: z.number(), data: z.unknown() }),
      await this.request('/tools/execute/proxy', 'POST', {
        connected_account_id: remote,
        user_id: userId,
        method: 'GET',
        endpoint: 'https://oauth2.googleapis.com/tokeninfo',
      }),
    );
    if (reply.status !== 200) throw brokerFailure();
    return this.parse(GoogleGrant, reply.data);
  }
  async execute(
    slug: string,
    remote: string,
    userId: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    const result = this.parse(
      z.object({ successful: z.boolean(), data: z.unknown(), error: z.unknown().optional() }),
      await this.request(
        `/tools/execute/${encodeURIComponent(slug)}`,
        'POST',
        { connected_account_id: remote, user_id: userId, arguments: args },
        signal,
      ),
    );
    if (!result.successful) throw brokerFailure(classifyToolFailure(result));
    return result.data;
  }
  async send(slug: string, remote: string, userId: string, args: Record<string, unknown>) {
    const reply = await this.request(
      `/tools/execute/${encodeURIComponent(slug)}`,
      'POST',
      { connected_account_id: remote, user_id: userId, arguments: args },
      undefined,
      true,
    );
    const result = z
      .object({ successful: z.boolean(), data: z.unknown(), error: z.unknown().optional() })
      .safeParse(reply);
    if (!result.success) throw brokerFailure('outcome_unknown');
    if (!result.data.successful) throw brokerFailure(classifyWriteFailure(result.data));
    return result.data.data;
  }
  async usage(from: number, to: number) {
    const report = this.parse(
      z.object({ total_quantity: z.string().regex(/^\d{1,12}$/) }),
      await this.request('/project/usage/tool_calls', 'POST', {
        from,
        to,
        group_by: 'toolkit_slug',
        limit: 1,
      }),
    );
    return Number(report.total_quantity);
  }
  async remove(remote: string) {
    try {
      await this.request(`/connected_accounts/${encodeURIComponent(remote)}`, 'DELETE');
    } catch (error) {
      if (!(error instanceof ApplicationFailure && error.reason === 'not_found')) throw error;
    }
  }
  async upsertTrigger(input: {
    slug: string;
    connectedAccountId: string;
    userId: string;
    triggerConfig?: Record<string, unknown>;
  }) {
    const reply = this.parse(
      z.looseObject({
        trigger_id: z.string().min(1).optional(),
        id: z.string().min(1).optional(),
        status: z.string().optional(),
      }),
      await this.request(`/trigger_instances/${encodeURIComponent(input.slug)}/upsert`, 'POST', {
        connected_account_id: input.connectedAccountId,
        user_id: input.userId,
        ...(input.triggerConfig && Object.keys(input.triggerConfig).length
          ? { trigger_config: input.triggerConfig }
          : {}),
      }),
    );
    const triggerId = reply.trigger_id ?? reply.id;
    if (!triggerId) throw brokerFailure('schema_changed');
    return { triggerId, status: reply.status ?? 'enabled' };
  }
  async setTriggerEnabled(triggerId: string, enabled: boolean) {
    await this.request(`/trigger_instances/manage/${encodeURIComponent(triggerId)}`, 'PATCH', {
      status: enabled ? 'enable' : 'disable',
    });
  }
  async deleteTrigger(triggerId: string) {
    try {
      await this.request(`/trigger_instances/manage/${encodeURIComponent(triggerId)}`, 'DELETE');
    } catch (error) {
      if (!(error instanceof ApplicationFailure && error.reason === 'not_found')) throw error;
    }
  }
}
