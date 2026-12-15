import { newRequestId, postV1 } from './api';
import { parseChatRetried } from '../../../contracts/generated/client.generated.mjs';
import type { ChatRetried } from '../../../contracts/generated/api-types.generated.ts';
import { modelValue, paid } from './models';
import type { Fallback } from './model-fallback';
import type { Model } from './schema';

export type RetryTarget =
  | { kind: 'chat'; chatId: string }
  | { kind: 'group'; groupId: string; botId: string };
export type RetryModel = { provider: string; id: string };
export type RetryScope = 'once' | 'chat';

export const ONLY_LATEST = 'Only the latest reply can be retried';

export function retryChoices(
  models: readonly Model[],
  failed: readonly RetryModel[],
  fallback: Pick<Fallback, 'models'> | null,
) {
  const skip = new Set(failed.map((ref) => modelValue(ref.provider, ref.id)));
  const usable = models.filter(
    (m) => m.visible !== false && !m.overCap && !skip.has(modelValue(m.provider, m.id)),
  );
  const options = [...usable.filter((m) => !paid(m)), ...usable.filter(paid)].map((m) =>
    modelValue(m.provider, m.id),
  );
  const order = (fallback?.models ?? [])
    .filter((m) => m.available)
    .map((m) => modelValue(m.provider, m.model));
  const listed = order.flatMap((value) => options.filter((option) => option === value));
  const ordered = new Set(order);
  return { listed, others: options.filter((value) => !ordered.has(value)) };
}

export type RetryRequest = {
  target: RetryTarget;
  actionId: string;
  model?: RetryModel;
  scope?: RetryScope;
  regenerate?: boolean;
  content?: string;
};
export type RetryResult = ChatRetried;

export async function sendRetry({
  target,
  actionId,
  model,
  scope,
  regenerate,
  content,
}: RetryRequest): Promise<RetryResult> {
  if (target.kind === 'group')
    return parseChatRetried(
      await postV1(`/api/v1/groups/${encodeURIComponent(target.groupId)}/retry`, {
        botId: target.botId,
        operationId: actionId,
        ...(model ? { model } : {}),
      }),
    );
  return parseChatRetried(
    await postV1(`/api/v1/chats/${encodeURIComponent(target.chatId)}/retry`, {
      operationId: actionId,
      ...(model ? { model, scope: scope ?? 'once' } : {}),
      ...(regenerate ? { regenerate: true } : {}),
      ...(content !== undefined ? { content } : {}),
    }),
  );
}
export const newActionId = newRequestId;
