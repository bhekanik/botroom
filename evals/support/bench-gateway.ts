import { normalizeContext } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import type { Context } from '@earendil-works/pi-ai';
import type { ModelCallOptions, ModelSet, PiModel } from '../../server/models/index.ts';

export type BenchGateway = {
  models: ReturnType<typeof createModels> & ModelSet;
  model: PiModel;
  choice: { provider: string; id: string; name: string; input: ('text' | 'image')[] };
};

export function benchGatewayFromEnv(modelEnv = 'BOTROOM_BENCH_MODEL'): BenchGateway | null {
  const baseUrl = process.env.BOTROOM_BENCH_BASE_URL?.trim();
  const apiKey = process.env.BOTROOM_BENCH_API_KEY?.trim();
  const id = (process.env[modelEnv] ?? process.env.BOTROOM_BENCH_MODEL)?.trim();
  if (!baseUrl || !apiKey || !id) return null;
  const provider = process.env.BOTROOM_BENCH_PROVIDER?.trim() || 'bench';
  const contextWindow = Number(process.env.BOTROOM_BENCH_CONTEXT_WINDOW) || 1_048_576;
  const model: PiModel = {
    provider,
    id,
    name: id,
    api: 'openai-completions',
    baseUrl,
    reasoning: false,
    input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens: 16_384,
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      supportsUsageInStreaming: true,
      maxTokensField: 'max_tokens',
      supportsStrictMode: false,
    },
  };
  const api = openAICompletionsApi();
  const models = createModels();
  const originalGetModel = models.getModel.bind(models);
  const originalGetModels = models.getModels.bind(models);
  models.getModel = ((p: string, m: string) =>
    p === provider && m === id ? model : originalGetModel(p, m)) as typeof models.getModel;
  models.getModels = ((p?: string) =>
    !p || p === provider ? [model] : originalGetModels(p)) as typeof models.getModels;
  models.streamSimple = (target: PiModel, context: Context, options: ModelCallOptions = {}) => {
    const { apiKey: _ignored, ...rest } = options;
    return api.streamSimple(target, normalizeContext(context), { ...rest, apiKey });
  };
  return {
    models,
    model,
    choice: { provider, id, name: id, input: ['text', 'image'] },
  };
}
