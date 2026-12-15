export type DeliverySource = { api: string; provider: string; model?: string; id?: string };
type Selected = { provider: string; model: string };

export const deliveredMessage = (source: DeliverySource, text: string, timestamp: number) => ({
  role: 'assistant',
  api: source.api,
  provider: source.provider,
  model: source.model ?? source.id,
  content: [{ type: 'text', text }] as [{ type: string; text: string }],
  stopReason: 'stop',
  timestamp,
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});

export function deliverySource(
  messages: readonly { role?: string; api?: unknown; provider?: unknown; model?: unknown }[],
  getModel: (
    provider: string,
    model: string,
  ) => { api?: unknown; provider?: unknown; id?: unknown } | undefined,
  selected: Selected,
): DeliverySource {
  const assistant = messages.findLast((message) => message.role === 'assistant');
  if (assistant && typeof assistant.api === 'string' && typeof assistant.provider === 'string')
    return {
      api: assistant.api,
      provider: assistant.provider,
      model: typeof assistant.model === 'string' ? assistant.model : undefined,
    };
  const known = getModel(selected.provider, selected.model);
  if (known && typeof known.api === 'string' && typeof known.provider === 'string')
    return {
      api: known.api,
      provider: known.provider,
      model: typeof known.id === 'string' ? known.id : selected.model,
    };
  return { api: 'botroom-delivery', provider: selected.provider, model: selected.model };
}
