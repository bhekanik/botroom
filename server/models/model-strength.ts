import { curateModels } from './model-curation.ts';
import { FAMILIES } from './openrouter-catalog.ts';
import type { Tier } from './openrouter-catalog.ts';

type Rankable = { provider: string; id: string; tier?: Tier | null };

export const ORCHESTRATOR_MIN_INTELLIGENCE = 65;

const SMALL_ORCHESTRATOR_ID =
  /(?:^|[-/_:])(?:nano|mini|lite|micro|tiny|small|haiku|luna|spark|flash-lite)(?:$|[-/_:.])/i;
const SMALL_PARAM_SIZE = /(?:^|[-/_:])(\d+(?:\.\d+)?)b(?:$|[-/_:.])/i;
const SMALL_PARAM_MAX_B = 14;

export type OrchestratorEligibility = {
  eligible: boolean;
  reason: string | null;
};

const slugOf = (model: Rankable) =>
  model.provider === 'openrouter'
    ? model.id
    : `${model.provider === 'openai-codex' ? 'openai' : model.provider}/${model.id}`;
const inFamily = (tier: Tier, slug: string) =>
  FAMILIES.some((family) => family.tier === tier && family.patterns.some((p) => p.test(slug)));

export function modelTier(model: Rankable): Tier | null {
  if (model.tier !== undefined || model.provider === 'openrouter') return model.tier ?? null;
  const slug = slugOf(model);
  return inFamily('strongest', slug) ? 'strongest' : inFamily('fast', slug) ? 'fast' : null;
}

function familyTierForGate(model: Rankable): Tier | null {
  const slug = slugOf(model);
  if (inFamily('strongest', slug)) return 'strongest';
  if (model.tier !== undefined) return model.tier;
  return inFamily('fast', slug) ? 'fast' : null;
}

export function orchestratorEligibility(
  model: Rankable & { intelligence?: number | null },
): OrchestratorEligibility {
  if (
    typeof model.intelligence === 'number' &&
    Number.isFinite(model.intelligence) &&
    model.intelligence < ORCHESTRATOR_MIN_INTELLIGENCE
  ) {
    return {
      eligible: false,
      reason: `Below the main orchestrator intelligence threshold (${Math.round(model.intelligence)} < ${ORCHESTRATOR_MIN_INTELLIGENCE}). Use it for background jobs, helpers, or fallback instead.`,
    };
  }
  if (familyTierForGate(model) === 'fast') {
    return {
      eligible: false,
      reason:
        'Fast small models are for background jobs, helpers, or fallback, not the main orchestrator.',
    };
  }
  if (SMALL_ORCHESTRATOR_ID.test(model.id)) {
    return {
      eligible: false,
      reason:
        'Small models cannot be selected as the main orchestrator. Use them for background jobs, helpers, or fallback instead.',
    };
  }
  const size = SMALL_PARAM_SIZE.exec(model.id);
  if (size && Number(size[1]) <= SMALL_PARAM_MAX_B) {
    return {
      eligible: false,
      reason:
        'Small local models (14B and under) cannot be selected as the main orchestrator. Use them for background jobs, helpers, or fallback instead.',
    };
  }
  return { eligible: true, reason: null };
}

export function assertOrchestratorModel(model: Rankable & { intelligence?: number | null }): void {
  const check = orchestratorEligibility(model);
  if (!check.eligible) {
    throw new Error(
      check.reason ??
        'This model does not meet the intelligence threshold for a main orchestrator.',
    );
  }
}

export function strongFirst<Model extends Rankable>(models: readonly Model[]): Model[] {
  const rank = (model: Model) => (modelTier(model) === 'strongest' ? 0 : 1);
  return [...models].sort((a, b) => rank(a) - rank(b));
}

export function strongDefault<Model extends Rankable>(models: Model[]): Model | undefined {
  const shown = curateModels(models);
  const strong = models.filter(
    (model, index) => shown[index]!.visible && modelTier(model) === 'strongest',
  );
  return strong.find((model) => model.provider === 'openai') ?? strong[0];
}
