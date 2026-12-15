import type { Chat, Model, WorkspaceState } from './schema';
import {
  parseWorkspaceFallback,
  parseWorkspaceAttempts,
} from '../../../contracts/generated/client.generated.mjs';
export {
  FallbackSchema,
  ModelAttemptSchema as Attempt,
} from '../../../contracts/generated/client.generated.mjs';
export type {
  WorkspaceModelFallback as Fallback,
  WorkspaceModelFallbackModel as FallbackModel,
} from '../../../contracts/generated/api-types.generated.ts';
import type { WorkspaceModelAttempt as ModelAttempt } from '../../../contracts/generated/api-types.generated.ts';
export type { ModelAttempt };
export function fallbackState(state: WorkspaceState) {
  return parseWorkspaceFallback(state.modelFallback);
}

const REASONS: Record<string, string> = {
  authentication: 'sign-in expired or invalid',
  credits: 'out of credits',
  quota: 'usage limit reached',
  cap: 'over your monthly limit',
  overall_cap: 'over your overall monthly limit',
  not_entitled: 'not in the subscription',
  unavailable: 'model unavailable',
  rate_limit: 'rate limited',
  outage: 'provider outage',
  no_key: 'no OpenRouter key',
  not_offered: 'not available now',
  images: 'can’t read images',
  invalid_request: 'invalid request',
  refusal: 'refused',
  context: 'conversation too long',
  restart: 'cut short by a restart',
  unknown: 'model error',
  attempt_limit: 'attempt limit reached',
};
function failureWords(failure: string | null): string {
  return failure && Object.hasOwn(REASONS, failure) ? REASONS[failure]! : 'failed';
}

export function modelLabel(
  models: readonly Pick<Model, 'provider' | 'id' | 'name'>[],
  provider: string,
  id: string,
): string {
  return models.find((m) => m.provider === provider && m.id === id)?.name || id;
}

const ROUTES: Record<string, string> = {
  openai: 'ChatGPT',
  'openai-codex': 'ChatGPT (Codex)',
  openrouter: 'OpenRouter',
};
export function routeName(provider: string): string {
  return Object.hasOwn(ROUTES, provider) ? ROUTES[provider]! : provider;
}

export function retryLine(
  attempts: readonly ModelAttempt[] | undefined,
  models: readonly Pick<Model, 'provider' | 'id' | 'name'>[],
  working = false,
): string | null {
  if (!attempts?.length) return null;
  const shown = attempts.filter((a) => a.failure !== 'attempt_limit');
  const failed = shown.filter((a) => a.outcome === 'failed' || a.outcome === 'skipped');
  if (!failed.length) return null;
  const firstProvider = new Map<string, string>();
  for (const a of shown) {
    const name = modelLabel(models, a.provider, a.model);
    if (!firstProvider.has(name)) firstProvider.set(name, a.provider);
  }
  const label = (a: ModelAttempt) => {
    const name = modelLabel(models, a.provider, a.model);
    return firstProvider.get(name) !== a.provider ? `${name} via ${routeName(a.provider)}` : name;
  };
  const answered = shown.findLast((a) => a.outcome === 'answered');
  if (
    answered &&
    label(answered) !== modelLabel(models, answered.provider, answered.model) &&
    failed.every(
      (a) =>
        modelLabel(models, a.provider, a.model) ===
        modelLabel(models, answered.provider, answered.model),
    )
  ) {
    return [
      `${label(answered)} answered`,
      ...failed.map(
        (a) =>
          `${routeName(a.provider)}: ${a.outcome === 'skipped' ? 'skipped, ' : ''}${failureWords(a.failure)}`,
      ),
    ].join(' · ');
  }
  const parts = failed.map(
    (a) =>
      `${label(a)} ${a.outcome === 'skipped' ? 'skipped' : 'failed'} (${failureWords(a.failure)})`,
  );
  return answered
    ? `${parts.join(' · ')} · retried with ${label(answered)}`
    : working
      ? `${parts.join(' · ')} · retrying`
      : parts.join(' · ');
}

export function chatAttempts(chat: Chat | undefined | null): ModelAttempt[] {
  return parseWorkspaceAttempts(chat?.modelAttempts);
}
