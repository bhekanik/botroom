import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ModelChoiceRef, ModelRef, ModelSet, PiModel } from './model-ref.ts';

export type UtilityChoice = { provider: string; id: string | null | undefined };
export type UtilityModels = ModelSet & {
  plan?(selected: UtilityChoice | null | undefined): UtilityChoice | null;
};
export type UtilityRequest<Cost> = {
  provider?: string | null;
  model?: string | null;
  excerpt: unknown;
  signal?: AbortSignal;
  cost: Cost;
};
export type UtilityUsage<Cost> = { model: PiModel; message: AssistantMessage; cost: Cost };

export function safeExcerpt(content: unknown): string | null {
  if (typeof content !== 'string' || !content.trim()) return null;
  if (
    /(?:password|passwd|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret)\s*[:=]|\bBearer\s+\S+|\bsk-(?:proj-)?[\w-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----/i.test(
      content,
    )
  )
    return null;
  return content.trim().slice(0, 2000);
}

export function selectUtilityModel<Choice extends ModelChoiceRef>(
  choices: Choice[],
  preference?: ModelRef | null,
): ModelChoiceRef | Choice | undefined;
export function selectUtilityModel<Choice extends ModelChoiceRef>(
  choices: Choice[],
  preference?: Partial<ModelRef> | null,
): UtilityChoice | Choice | undefined;
export function selectUtilityModel<Choice extends ModelChoiceRef>(
  choices: Choice[],
  preference?: Partial<ModelRef> | null,
) {
  return preference?.provider
    ? { provider: preference.provider, id: preference.model }
    : choices.find((c) => /astra/i.test(c.id)) ||
        choices.find((c) => /mini|nano|flash/i.test(c.id)) ||
        choices.find((c) => /luna/i.test(c.id)) ||
        choices[0];
}

export const modelsFor = <Cost>(
  models: UtilityModels | ((cost: Cost) => UtilityModels),
  cost: Cost,
): UtilityModels => (typeof models === 'function' ? models(cost) : models);

export function startFrom(
  models: UtilityModels,
  offered: ModelChoiceRef[],
  selected: UtilityChoice | null | undefined,
): UtilityChoice | null {
  if (selected && offered.some((c) => c.provider === selected.provider && c.id === selected.id))
    return selected;
  return models.plan?.(selected) ?? null;
}
