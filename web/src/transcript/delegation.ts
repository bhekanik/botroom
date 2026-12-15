import { ModelDelegationResultSchema as Result } from '../../../contracts/generated/client.generated.mjs';
import type { WorkspaceModelDelegationResult } from '../../../contracts/generated/api-types.generated.ts';
import { retryLine, type Chat, type ModelAttempt, type Model } from '@/data';

export const DELEGATION_SAFETY_STOP =
  'Botroom stopped after 50 helper and teammate runs in this conversation. That is a safety stop, not a limit on helpers or teammates. Send the next task on its own.';

export type DelegationResult = {
  chatId: string | null;
  reply: string | null;
  taskId: string | null;
  rescue: string | null;
  attempts: ModelAttempt[] | null;
  limitReached: boolean;
};

export function delegationResult(output: string): DelegationResult {
  let parsed: WorkspaceModelDelegationResult | null = null;
  try {
    parsed = Result.parse(JSON.parse(output));
  } catch {}
  return {
    chatId: parsed?.chatId === undefined ? null : String(parsed.chatId),
    reply: parsed?.reply?.trim() || null,
    taskId: parsed?.delegatedTaskId || null,
    rescue: parsed?.rescue?.notice?.trim() || null,
    attempts: parsed?.modelAttempts ?? null,
    limitReached: parsed === null && output.includes(DELEGATION_SAFETY_STOP),
  };
}

export function delegationChat(chats: readonly Chat[], id: string | null) {
  return (
    chats.find((chat) => chat.id === id) ??
    (id && /^\d+$/.test(id) ? chats.find((chat) => chat.id === `${id}.0`) : undefined)
  );
}

export function delegationNote(
  result: DelegationResult,
  models: readonly Pick<Model, 'provider' | 'id' | 'name'>[],
  legacy: ModelAttempt[],
): string | null {
  return result.rescue ?? retryLine(result.attempts ?? legacy, models);
}
