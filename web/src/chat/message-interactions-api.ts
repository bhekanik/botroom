import { postV1, sendMessage, type MessageInput } from '@/data';
import {
  parseMessageInteractions,
  parseReactionReceipt,
  parseGroupMessageInteractions,
  parseGroupReactionReceipt,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  MessageTarget,
  MessageInteractionsView,
  ReactionSet,
} from '../../../contracts/generated/api-types.generated.ts';

export const messageTargetKey = (target: MessageTarget) =>
  JSON.stringify([target.entryId, target.messageIndex]);
export const messageInteractionKey = (chatId: string, context: string, targets?: string) =>
  ['message-interactions', chatId, context, ...(targets === undefined ? [] : [targets])] as const;

export async function readMessageInteractions(
  chatId: string,
  targets: MessageTarget[],
  scope: 'chat' | 'group' = 'chat',
): Promise<MessageInteractionsView> {
  const parse = scope === 'group' ? parseGroupMessageInteractions : parseMessageInteractions;
  const result = parse(
    await postV1(
      `/api/v1/${scope === 'group' ? 'groups' : 'chats'}/${encodeURIComponent(chatId)}/message-interactions/read`,
      { targets },
    ),
  );
  const requested = new Set(targets.map(messageTargetKey));
  if (
    result.messages.length !== requested.size ||
    result.messages.some((message) => !requested.delete(messageTargetKey(message.target)))
  )
    throw new Error('Could not load these message reactions. Try again.');
  return result;
}

export async function setMessageReaction(
  chatId: string,
  input: ReactionSet,
  scope: 'chat' | 'group' = 'chat',
) {
  const parse = scope === 'group' ? parseGroupReactionReceipt : parseReactionReceipt;
  const result = parse(
    await postV1(
      `/api/v1/${scope === 'group' ? 'groups' : 'chats'}/${encodeURIComponent(chatId)}/reactions`,
      input,
    ),
  );
  if (
    result.operationId !== input.operationId ||
    messageTargetKey(result.message.target) !== messageTargetKey(input.target)
  )
    throw new Error('Could not confirm your reaction. Check the message before trying again.');
  return result;
}

export async function sendReply(input: MessageInput): Promise<void> {
  return sendMessage(input);
}
