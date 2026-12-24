import { isContextOverflow } from '@earendil-works/pi-ai';

import { plainReason, retryClassOf } from '../../contracts/index.ts';
import { isCustomProvider } from '../vault/index.ts';

import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { RetryClass } from '../../contracts/index.ts';

export type FailureVerdict = {
  kind: string;
  retryClass: RetryClass;
  nextModel: boolean;
  reason: string;
};

export type FailureClass = Pick<FailureVerdict, 'kind' | 'reason'> & { test: RegExp };

export type ModelCallEnd = Partial<AssistantMessage>;

export type FailureDescription = {
  kind: string;
  retryClass: RetryClass;
  nextModel: boolean;
  text: string;
};

export const FAILURE_CLASSES: readonly [FailureClass, ...FailureClass[]] = Object.freeze([
  {
    kind: 'cancelled',
    reason: 'stopped',
    test: /^(?:request was aborted|aborted|this operation was aborted)\.?$/i,
  },
  {
    kind: 'restart',
    reason: 'a restart cut it short',
    test: /original model request may have been sent/i,
  },
  {
    kind: 'refusal',
    reason: 'refused by the provider’s content policy',
    test: /content.?(?:policy|filter|management)|safety system|flagged|violat(?:es|ion of) .*polic|moderation/i,
  },
  {
    kind: 'authentication',
    reason: 'sign-in expired or invalid',
    test: /(?<![a-z0-9])401(?![a-z0-9])|token_expired|refresh_token_(?:invalidated|expired)|Sign in to your own ChatGPT|reconnect ChatGPT|OAuth token request failed \(400\)|invalid_grant|invalid_api_key|incorrect api key|invalid (?:authentication|api key|access token)|(?:authentication|access|auth) token (?:is |has )?(?:expired|invalid)|authentication (?:failed|required)|unauthori[sz]ed/i,
  },
  {
    kind: 'credits',
    reason: 'out of credits',
    test: /insufficient.?(?:credits?|funds|balance)|more credits|out of credits|credit balance|available balance|payment required|(?<![a-z0-9])402(?![a-z0-9])|billing|out of budget/i,
  },
  {
    kind: 'quota',
    reason: 'usage limit reached',
    test: /insufficient_quota|quota exceeded|exceeded your current quota|usage.?limit|usage_limit|openrouter_key_limit|key limit exceeded|subscription_sharing_[a-z_]*limit|monthly usage limit/i,
  },
  {
    kind: 'cap',
    reason: 'over your monthly OpenRouter limit',
    test: /monthly openrouter limit reached/i,
  },
  {
    kind: 'overall_cap',
    reason: 'over your overall monthly limit',
    test: /overall monthly limit of \$[\d,.]+ is used up/i,
  },
  {
    kind: 'not_entitled',
    reason: 'not included in the subscription',
    test: /usage_not_included|not (?:included|available) (?:in|on|with) your (?:plan|subscription)|not entitled|not supported when using codex with a chatgpt account|do(?:es)? not have access to (?:the )?model/i,
  },
  {
    kind: 'unavailable',
    reason: 'model unavailable',
    test: /model.?not.?found|model_not_found|no endpoints found|unknown model|model .{0,80}(?:does not exist|is not available|was not found|is deprecated|has been deprecated)|not a valid model|(?<![a-z0-9])404(?![a-z0-9])/i,
  },
  {
    kind: 'rate_limit',
    reason: 'rate limited',
    test: /rate.?limit|too many requests|(?<![a-z0-9])429(?![a-z0-9])|resourceexhausted/i,
  },
  {
    kind: 'outage',
    reason: 'provider outage',
    test: /(?<![a-z0-9])(?:500|502|503|504|520|524|529)(?![a-z0-9])|overloaded|server.?error|internal.?error|service.?(?:is.?)?(?:temporarily.?)?unavailable|bad gateway|gateway time|provider.?returned.?(?:an.?)?error|upstream|at capacity|fetch failed|network.?error|connection.?(?:refused|error|lost|reset)|enotfound|eai_again|socket hang up|timed? ?out/i,
  },
  {
    kind: 'invalid_request',
    reason: 'the request was invalid',
    test: /(?<![a-z0-9])4\d\d(?![a-z0-9])|invalid.?request|bad request|unsupported (?:parameter|value)|invalid (?:parameter|value|schema)/i,
  },
]);

const NEXT_MODEL: ReadonlySet<RetryClass> = new Set(['transient', 'auth', 'quota']);

function verdictOf({ kind, reason }: Pick<FailureVerdict, 'kind' | 'reason'>): FailureVerdict {
  const retryClass = retryClassOf(kind);
  return Object.freeze({ kind, reason, retryClass, nextModel: NEXT_MODEL.has(retryClass) });
}

export const UNKNOWN: FailureVerdict = verdictOf({ kind: 'unknown', reason: 'model error' });

const PROVIDER_WIDE_LIMIT_RE =
  /openrouter_key_limit|"scope"\s*:\s*"key_limit"|key limit exceeded|monthly openrouter limit|overall monthly limit/i;

export function isProviderExhausted(
  message: ModelCallEnd | null | undefined,
  verdict: FailureVerdict,
): boolean {
  if (verdict.kind === 'cap' || verdict.kind === 'overall_cap') return true;
  if (verdict.kind !== 'quota' && verdict.kind !== 'credits') return false;
  const text = typeof message?.errorMessage === 'string' ? message.errorMessage.slice(0, 4000) : '';
  return PROVIDER_WIDE_LIMIT_RE.test(text);
}

export function classifyModelFailure(message: ModelCallEnd | null | undefined): FailureVerdict {
  if (!message || typeof message !== 'object') return UNKNOWN;
  if (message.stopReason === 'aborted') return verdictOf(FAILURE_CLASSES[0]);
  if (message.stopReason !== 'error') return UNKNOWN;
  const text = typeof message.errorMessage === 'string' ? message.errorMessage.slice(0, 4000) : '';
  if (isContextOverflow({ ...message, errorMessage: text } as AssistantMessage))
    return verdictOf({ kind: 'context', reason: 'the conversation is too long for this model' });
  const rule = FAILURE_CLASSES.find((candidate) => candidate.test.test(text));
  return rule ? verdictOf(rule) : UNKNOWN;
}

export const PROVIDER_NAMES: Readonly<Record<string, string>> = Object.freeze({
  openai: 'OpenAI',
  'openai-codex': 'ChatGPT',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
  google: 'Google',
  xai: 'xAI',
});

export const providerName = (provider: unknown): string =>
  isCustomProvider(provider)
    ? 'Your OpenAI-compatible provider'
    : typeof provider === 'string' && Object.hasOwn(PROVIDER_NAMES, provider)
      ? PROVIDER_NAMES[provider]!
      : typeof provider === 'string' && provider
        ? provider
        : 'The provider';

export function describeFailure(message: ModelCallEnd | null | undefined): FailureDescription {
  const found = classifyModelFailure(message);
  return {
    kind: found.kind,
    retryClass: found.retryClass,
    nextModel: found.nextModel,
    text: plainReason(found.kind, providerName(message?.provider)),
  };
}

export function annotateFailures<
  Entry extends { model?: (ModelCallEnd | null | undefined)[] | null },
>(entries: Entry[]): Entry[] {
  return entries.map((entry) =>
    !entry.model?.some((message) => message?.errorMessage)
      ? entry
      : {
          ...entry,
          model: entry.model.map((message) =>
            message?.errorMessage ? { ...message, failure: describeFailure(message) } : message,
          ),
        },
  );
}

export const describeFailureKind = (kind: unknown, provider: unknown): string =>
  plainReason(kind, providerName(provider));
