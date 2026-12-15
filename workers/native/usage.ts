import { count, object } from './records.ts';
import type { TokenUsage } from './records.ts';
import type { CodexTokenUsage } from './cli-messages.ts';

export function claudeUsage(usage: unknown): TokenUsage | null {
  if (!object(usage)) return null;
  return {
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite: count(usage.cache_creation_input_tokens),
  };
}
export function codexUsageTracker() {
  let usage: TokenUsage | null = null,
    lastTotal: unknown;
  return {
    update(tokenUsage: CodexTokenUsage) {
      const total = tokenUsage?.total?.totalTokens;
      if (total === undefined || total !== lastTotal)
        usage = addCodexUsage(usage, tokenUsage?.last);
      lastTotal = total;
      return usage;
    },
  };
}
export function addCodexUsage(total: TokenUsage | null, last: unknown): TokenUsage | null {
  if (!object(last)) return total;
  const cached = count(last.cachedInputTokens);
  const next = total ?? { inputTokens: 0, outputTokens: 0, cacheRead: 0, cacheWrite: 0 };
  return {
    inputTokens: next.inputTokens + Math.max(0, count(last.inputTokens) - cached),
    outputTokens: next.outputTokens + count(last.outputTokens),
    cacheRead: next.cacheRead + cached,
    cacheWrite: next.cacheWrite + count(last.cacheWriteInputTokens),
  };
}
