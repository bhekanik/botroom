import {
  MessageInteractionsRead,
  MessageInteractionsView,
  ReactionReceipt,
  ReactionSet,
} from '../../contracts/index.ts';
import type { MessageTargetValue } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { MessageReactionStorage, ReactionConflict } from './message-reaction-storage.ts';
import { targetMessage } from '../conversation/index.ts';
import type { TranscriptEntry } from '../conversation/index.ts';

type ResolvedTarget = {
  target: MessageTargetValue;
  role: 'user' | 'assistant';
  text: string;
};

type ReactionDelivery = {
  principal: Principal;
  chatId: string;
  operationId: string;
  emoji: string;
  target: ResolvedTarget;
};

type Dependencies = {
  reactions: MessageReactionStorage;
  assertPrincipal: (principal: Principal) => Promise<void>;
  assertChat: (principal: Principal, chatId: string, action: 'read' | 'send') => void;
  readEntries: (chatId: string) => Promise<readonly TranscriptEntry[]>;
  changed: (chatId: string) => void;
  deliverReaction?: (delivery: ReactionDelivery) => Promise<void> | void;
};

export function createMessageInteractionApplication(deps: Dependencies) {
  const missing = () => new ApplicationFailure('not_found', 'Message not found.');
  async function messages(
    principal: Principal,
    chatId: string,
    targets: readonly MessageTargetValue[],
    write = false,
  ): Promise<ResolvedTarget[]> {
    if (principal.token)
      throw new ApplicationFailure('operation_denied', 'Use the app to react to a message.');
    await deps.assertPrincipal(principal);
    deps.assertChat(principal, chatId, 'read');
    if (write) deps.assertChat(principal, chatId, 'send');
    const entries = await deps.readEntries(chatId);
    await deps.assertPrincipal(principal);
    deps.assertChat(principal, chatId, 'read');
    if (write) deps.assertChat(principal, chatId, 'send');
    const resolved: ResolvedTarget[] = [];
    for (const target of targets) {
      const found = targetMessage(entries, target);
      if (!found) throw missing();
      resolved.push(found);
    }
    return resolved;
  }

  return {
    async readMessageInteractions(principal: Principal, chatId: string, input: unknown) {
      const parsed = MessageInteractionsRead.safeParse(input);
      if (!parsed.success)
        throw new ApplicationFailure(
          'invalid_input',
          'Choose up to 100 messages in this conversation.',
        );
      await messages(principal, chatId, parsed.data.targets);
      return MessageInteractionsView.parse({
        messages: parsed.data.targets.map((target) =>
          deps.reactions.read(principal.accountId, chatId, target),
        ),
      });
    },
    async setMessageReaction(principal: Principal, chatId: string, input: unknown) {
      const parsed = ReactionSet.safeParse(input);
      if (!parsed.success)
        throw new ApplicationFailure('invalid_input', 'Choose one message and a reaction.');
      const [resolved] = await messages(principal, chatId, [parsed.data.target], true);
      if (!resolved || resolved.role === 'user')
        throw new ApplicationFailure('invalid_input', 'You can only react to a bot’s message.');
      let result;
      try {
        result = deps.reactions.set(principal.accountId, chatId, parsed.data);
      } catch (error) {
        if (error instanceof ReactionConflict)
          throw new ApplicationFailure('idempotency_conflict', error.message);
        if (error instanceof Error && error.message === 'Choose one emoji.')
          throw new ApplicationFailure('invalid_input', error.message);
        throw error;
      }
      if (result.changed) {
        deps.changed(chatId);
        if (parsed.data.emoji !== null && deps.deliverReaction) {
          await deps.deliverReaction({
            principal,
            chatId,
            operationId: parsed.data.operationId,
            emoji: parsed.data.emoji,
            target: resolved,
          });
        }
      }
      return ReactionReceipt.parse(result.receipt);
    },
  };
}
export type MessageInteractionApplication = ReturnType<typeof createMessageInteractionApplication>;
