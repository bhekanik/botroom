import { curateModels } from './model-curation.ts';
import { FAMILIES } from './openrouter-catalog.ts';
import type { Tier } from './openrouter-catalog.ts';

type Rankable = { provider: string; id: string; tier?: Tier | null };

const slugOf = (model: Rankable) =>
  model.provider === 'openrouter' ? model.id : `${model.provider}/${model.id}`;
const inFamily = (tier: Tier, slug: string) =>
  FAMILIES.some((family) => family.tier === tier && family.patterns.some((p) => p.test(slug)));

export function modelTier(model: Rankable): Tier | null {
  if (model.tier !== undefined || model.provider === 'openrouter') return model.tier ?? null;
  const slug = slugOf(model);
  return inFamily('strongest', slug) ? 'strongest' : inFamily('fast', slug) ? 'fast' : null;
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
