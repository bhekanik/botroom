import { WORKSPACE_OWNER, HOUSEHOLD_OWNER, SELF } from '../access/index.ts';
import { FIRECRAWL, viaMeta } from '../vault/index.ts';
import type { Credentials, SecretField, SecretRow, Vault } from '../vault/index.ts';
import {
  UNTRUSTED_NOTE,
  creditsOf,
  errorCode,
  requiresActionUrl,
  searchResult,
} from './job-search-answer.ts';
import type { FirecrawlAnswer } from './job-search-answer.ts';
import {
  CREDENTIAL_REQUEST,
  DEFAULT_SECRET,
  DOCS_PAGE,
  FIRECRAWL_BASE,
  FIRECRAWL_HOST,
  LIMITS,
  ROUTES,
  checkArgs,
  credentialRef,
  requestFor,
} from './job-search-request.ts';
import type { JobSearchInput } from './job-search-request.ts';

export {
  ACTIONS,
  CREDENTIAL_REQUEST,
  DEFAULT_CREDENTIAL,
  DEFAULT_SECRET,
  DOCS_PAGE,
  FIRECRAWL_BASE,
  FIRECRAWL_HOST,
  KEYS_URL,
  LIMITS,
  ROUTES,
  checkArgs,
  credentialRef,
} from './job-search-request.ts';
export type { JobAction, JobSearchInput } from './job-search-request.ts';
export { UNTRUSTED_NOTE, alexandriaPayload, creditsOf, formatResult } from './job-search-answer.ts';

type Fetch = typeof globalThis.fetch;
type SecretStore = Pick<Vault, 'available' | 'row' | 'allows' | 'value' | 'record' | 'db'>;
type Sharing = Pick<Credentials, 'owner' | 'shared'>;
type SearchUsage = {
  account: string;
  botId: string | null;
  chatId: string | null;
  kind: 'search';
  resource: string;
  quantity: Record<string, number>;
  amountMicros: number;
  pricing: 'metered';
  meta: { via?: string };
};
type JobSearchOptions = {
  vault?: SecretStore | null;
  credentials?: Sharing | null;
  record?: (event: SearchUsage) => unknown;
  fetch?: Fetch;
  now?: () => number;
  timeoutMs?: number;
};
type KeyProblem = {
  status: string;
  reason: string;
  message: string;
  credentialRequest?: typeof CREDENTIAL_REQUEST;
};
type KeyOutcome =
  | { key: string; name: string; via: typeof HOUSEHOLD_OWNER | typeof SELF; problem?: undefined }
  | { problem: KeyProblem; key?: undefined };

const JOB_SEARCH_SINK = Object.freeze({
  sink: 'net.read',
  method: 'POST',
  destination: FIRECRAWL_HOST,
  dataClass: 'private',
  effect: 'Search Firecrawl Alexandria jobs and people data',
});

export function declaresHost(hosts: unknown, host = FIRECRAWL_HOST) {
  return (
    Array.isArray(hosts) &&
    hosts.some(
      (declared) =>
        declared === host ||
        (declared.startsWith('*.') &&
          host.endsWith(declared.slice(1)) &&
          host.length > declared.length - 1),
    )
  );
}

const discard = (response: Response) => response.body?.cancel().catch(() => {});

export class JobSearch {
  declare vault: SecretStore | null;
  declare credentials: Sharing | null;
  declare record: (event: SearchUsage) => unknown;
  declare fetchImpl: Fetch;
  declare now: () => number;
  declare timeoutMs: number;

  constructor({
    vault = null,
    credentials = null,
    record = () => {},
    fetch: fetchImpl = (...args) => globalThis.fetch(...args),
    now = Date.now,
    timeoutMs = 20_000,
  }: JobSearchOptions = {}) {
    Object.assign(this, { vault, credentials, record, fetchImpl, now, timeoutMs });
  }

  #row(account: string, name: string): SecretRow | undefined {
    try {
      return this.vault!.row(account, name);
    } catch {
      return undefined;
    }
  }

  #lent(
    account: string,
    name: string = DEFAULT_SECRET,
    field: string | null = null,
  ): SecretRow | null {
    const { credentials } = this;
    if (
      !credentials ||
      account === credentials.owner ||
      name !== DEFAULT_SECRET ||
      field ||
      !credentials.shared(FIRECRAWL)
    )
      return null;
    const row = this.#row(credentials.owner, name);
    return row && declaresHost(JSON.parse(row.uses).hosts) && JSON.parse(row.fields).length === 1
      ? row
      : null;
  }

  household(account: string) {
    if (!this.credentials || !this.vault?.available) return {};
    const own = this.#row(account, DEFAULT_SECRET);
    if (account === this.credentials.owner)
      return own ? { householdCanUse: this.credentials.shared(FIRECRAWL) } : {};
    return !own && this.#lent(account) ? { usingHouseholdKey: true } : {};
  }

  key(account: string, botId: string | null, chatId: string | null, reference: string): KeyOutcome {
    const parsed = credentialRef(reference);
    if (parsed.problem)
      return { problem: { status: 'refused', reason: 'credential', message: parsed.problem } };
    if (!this.vault?.available)
      return {
        problem: {
          status: 'no_credential',
          reason: 'no_vault',
          message:
            'Job search needs the encrypted vault, which needs the server secret (BETTER_AUTH_SECRET). Tell the person this is a server setup problem.',
        },
      };
    const { name, field } = parsed.ref;
    const own = this.#row(account, name);
    const lent = own ? null : this.#lent(account, name, field);
    const row = own ?? lent;
    if (!row || (!lent && !this.vault.allows(account, name, botId)))
      return {
        problem: {
          status: 'no_credential',
          reason: 'missing',
          credentialRequest: CREDENTIAL_REQUEST,
          message:
            'Job search needs a Firecrawl API key. Call request_credential with credentialRequest from this result, end your turn, and call job_search again once Botroom says it is saved. The person pastes the key into a secure card and you never see it.',
        },
      };
    const uses = JSON.parse(row.uses);
    if (!declaresHost(uses.hosts))
      return {
        problem: {
          status: 'setup_needed',
          reason: 'host_not_declared',
          message: `The saved secret “${name}” doesn’t declare api.firecrawl.dev as a host, so Botroom won’t send it there. ${name === DEFAULT_SECRET ? 'Ask the person to remove the key and add it again in Settings › Tools › Job search, then try again.' : 'Ask the person to add api.firecrawl.dev under “Where it is used” for that secret in Settings › Safety › Keys and passwords, then try again.'}`,
        },
      };
    const fields: [SecretField, ...SecretField[]] = JSON.parse(row.fields);
    const chosen = field ?? (fields.length === 1 ? fields[0].name : null);
    if (field && !fields.some((entry) => entry.name === field))
      return {
        problem: {
          status: 'refused',
          reason: 'credential',
          message: `“${name}” has no field “${field}”. Its fields are ${fields.map((f) => f.name).join(', ')}.`,
        },
      };
    if (!chosen)
      return {
        problem: {
          status: 'refused',
          reason: 'credential',
          message: `“${name}” has several fields (${fields.map((f) => f.name).join(', ')}). Write {{secret:${name}.${fields[0].name}}}.`,
        },
      };
    let value: string;
    try {
      value = this.vault.value(row, chosen);
    } catch {
      return {
        problem: {
          status: 'no_credential',
          reason: 'unreadable',
          credentialRequest: CREDENTIAL_REQUEST,
          message:
            'The saved Firecrawl key can’t be read. Ask the person for it again with request_credential, then try again.',
        },
      };
    }
    if (typeof value !== 'string' || !value.trim())
      return {
        problem: {
          status: 'no_credential',
          reason: 'unreadable',
          credentialRequest: CREDENTIAL_REQUEST,
          message:
            'The saved Firecrawl key is empty. Ask the person for it again with request_credential, then try again.',
        },
      };
    try {
      if (lent)
        this.vault.record(this.credentials!.owner, 'used', name, {
          detail: `Used by job_search for a household member, on the server for ${FIRECRAWL_HOST}.`,
        });
      else
        this.vault.record(account, 'used', name, {
          botId,
          chatId,
          detail: `Used by job_search on the server for ${FIRECRAWL_HOST}.`,
        });
      this.vault.db
        ?.prepare('UPDATE vault_secrets SET lastUsed=? WHERE id=?')
        .run(this.now(), row.id);
    } catch {}
    return { key: value.trim(), name, via: lent ? HOUSEHOLD_OWNER : SELF };
  }

  async run(
    action: string,
    args: JobSearchInput,
    {
      account = WORKSPACE_OWNER,
      botId = null,
      chatId = null,
      signal,
    }: {
      account?: string;
      botId?: string | null;
      chatId?: string | null;
      signal?: AbortSignal;
    } = {},
  ) {
    signal?.throwIfAborted();
    const base = {
      action,
      provider: ROUTES[action]?.provider ?? 'firecrawl',
      sink: JOB_SEARCH_SINK.sink,
      data_class: JOB_SEARCH_SINK.dataClass,
    };
    const checked = checkArgs(action, args);
    if (checked.problem)
      return { ...base, status: 'refused', reason: 'arguments', message: checked.problem };
    const credential = this.key(account, botId, chatId, checked.credential);
    if (credential.problem) return { ...base, ...credential.problem };

    const request = requestFor(checked);
    const route = request.route;
    const body =
      request.kind === 'web'
        ? request.options
        : {
            alexandria: {
              provider: route.provider,
              capability: route.capability,
              options: request.options,
            },
          };
    const path = request.kind === 'web' ? '/search' : '/scrape';
    let response: Response;
    try {
      response = await this.fetchImpl(`${FIRECRAWL_BASE}${path}`, {
        method: 'POST',
        redirect: 'manual',
        headers: { authorization: `Bearer ${credential.key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.any([
          AbortSignal.timeout(this.timeoutMs),
          ...([signal].filter(Boolean) as AbortSignal[]),
        ]),
      });
    } catch (error) {
      signal?.throwIfAborted();
      const timeout = (error as { name?: unknown } | null)?.name === 'TimeoutError';
      return {
        ...base,
        capability: route.capability,
        status: 'provider_error',
        retryable: true,
        message: timeout
          ? `Firecrawl didn’t answer within ${Math.round(this.timeoutMs / 1000)} s.`
          : 'Couldn’t reach Firecrawl.',
      };
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      signal?.throwIfAborted();
      await discard(response);
      return {
        ...base,
        capability: route.capability,
        status: 'provider_error',
        retryable: true,
        message: 'Firecrawl’s answer couldn’t be read.',
      };
    }
    signal?.throwIfAborted();
    let json: FirecrawlAnswer = null;
    if (text.length <= LIMITS.bodyBytes) {
      try {
        json = JSON.parse(text);
      } catch {}
    }
    const code = errorCode(json);
    if (code === 'THIRD_PARTY_DATA_TERMS_REQUIRED' || response.status === 451) {
      const link = requiresActionUrl(json);
      return {
        ...base,
        capability: route.capability,
        status: 'setup_needed',
        reason: 'provider_terms',
        link: link ?? DOCS_PAGE,
        message:
          'BlitzAPI’s data terms need an organisation admin to accept them before this provider can be used. Open the link, accept the terms, then ask again. Botroom cannot accept terms for the person.',
      };
    }
    if (response.status === 401)
      return {
        ...base,
        capability: route.capability,
        status: 'no_credential',
        reason: 'rejected',
        credentialRequest: CREDENTIAL_REQUEST,
        message:
          'Firecrawl didn’t accept the saved key. Ask the person for it again with request_credential, then try again.',
      };
    if (response.status === 403)
      return {
        ...base,
        capability: route.capability,
        status: 'setup_needed',
        reason: 'not_allowed',
        link: DOCS_PAGE,
        message:
          'The saved Firecrawl key isn’t allowed to use Alexandria. The person can check that their Firecrawl team has Alexandria access, then ask again.',
      };
    if (response.status === 402)
      return {
        ...base,
        capability: route.capability,
        status: 'provider_error',
        retryable: false,
        message:
          'The Firecrawl account’s credits or plan limit is used up for now. The person can check their Firecrawl plan.',
      };
    if (response.status === 429)
      return {
        ...base,
        capability: route.capability,
        status: 'provider_error',
        retryable: true,
        message: 'Firecrawl is rate limiting these requests. Try again shortly.',
      };
    if (!response.ok || !json || json.success === false) {
      return {
        ...base,
        capability: route.capability,
        status: 'provider_error',
        retryable: response.status >= 500,
        message: `Firecrawl answered with an error${response.status ? ` (${response.status})` : ''}.`,
      };
    }

    const credits = creditsOf(json);
    if (credential.via === HOUSEHOLD_OWNER) {
      try {
        this.record({
          account,
          botId,
          chatId,
          kind: 'search',
          resource: FIRECRAWL,
          quantity: { searches: 1, ...(credits !== null ? { credits } : {}) },
          amountMicros: 0,
          pricing: 'metered',
          meta: viaMeta(credential.via),
        });
      } catch {}
    }
    const head = {
      ...base,
      capability: route.capability,
      label: route.label,
      status: 'ok',
      ...(credits !== null ? { credits } : {}),
      notice: UNTRUSTED_NOTE,
    };
    return searchResult(json, request.kind, checked, head);
  }
}
