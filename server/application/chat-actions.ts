import { ChatRetried, ChatRetry } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { sessionOperations } from './session-operations.ts';

export type ChatActionDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  retry: (
    principal: Principal,
    chatId: string,
    change: {
      operationId: string;
      model?: { provider: string; id: string } | undefined;
      scope?: 'once' | 'chat' | undefined;
      regenerate?: boolean | undefined;
      content?: string | undefined;
      expectedRunId?: string | undefined;
    },
  ) => Promise<unknown>;
};

export function createChatActions(deps: ChatActionDependencies) {
  const { write } = sessionOperations(deps.assertPrincipal);
  return {
    retryChat: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'retry a turn',
        '{operationId, model?, scope?, regenerate?, content?, expectedRunId?}',
        ChatRetry,
        input,
        ChatRetried,
        (change) => deps.retry(principal, chatId, change),
      ),
  };
}
export type ChatActions = ReturnType<typeof createChatActions>;
