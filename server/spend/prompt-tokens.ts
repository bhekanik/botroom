export const promptTokens = (
  quantity: { inputTokens?: number; cacheRead?: number; cacheWrite?: number } | null | undefined,
): number =>
  (quantity?.inputTokens || 0) + (quantity?.cacheRead || 0) + (quantity?.cacheWrite || 0);
