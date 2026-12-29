import type {
  MessageInteractionsView,
  ReactionSet,
} from '../../../contracts/generated/api-types.generated.ts';
import { ReactionSetSchema } from '../../../contracts/generated/client.generated.mjs';
import { z } from '@/lib/zod-config';
import { ApiError } from '@/data';
import { messageTargetKey } from './message-interactions-api';

const KEY = 'botroom-message-reaction';
const SavedReaction = z.object({ context: z.string(), chatId: z.string(), input: z.unknown() });
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class ReactionRecovery {
  constructor(private storage: Storage) {}

  read(context: string, chatId: string): ReactionSet | null {
    try {
      const result = SavedReaction.safeParse(
        JSON.parse(this.storage.getItem(this.key(context, chatId)) ?? 'null'),
      );
      if (!result.success || result.data.context !== context || result.data.chatId !== chatId)
        return null;
      return ReactionSetSchema.parse(result.data.input);
    } catch {
      return null;
    }
  }

  save(context: string, chatId: string, input: ReactionSet) {
    try {
      this.storage.setItem(this.key(context, chatId), JSON.stringify({ context, chatId, input }));
    } catch {
      throw new Error('Could not save your reaction for recovery. Try again.');
    }
  }

  clear(context: string, chatId: string, operationId: string) {
    if (this.read(context, chatId)?.operationId === operationId)
      this.storage.removeItem(this.key(context, chatId));
  }

  private key(context: string, chatId: string) {
    return `${KEY}:${JSON.stringify([context, chatId])}`;
  }
}

export const reactionKeepsOperation = (error: unknown): boolean =>
  !(error instanceof ApiError) || error.network || (error.status ?? 0) >= 500;

export type ReactionChoice =
  | { disposition: 'new'; input: ReactionSet }
  | { disposition: 'replayed'; input: ReactionSet }
  | { disposition: 'refused'; reason: 'other_reaction_unconfirmed' };
export function chooseReaction(
  saved: ReactionSet | null,
  target: ReactionSet['target'],
  emoji: string | null,
  expectedRevision: number,
  operationId: string,
): ReactionChoice {
  if (!saved)
    return { disposition: 'new', input: { operationId, target, emoji, expectedRevision } };
  if (messageTargetKey(saved.target) !== messageTargetKey(target) || saved.emoji !== emoji)
    return { disposition: 'refused', reason: 'other_reaction_unconfirmed' };
  return { disposition: 'replayed', input: saved };
}

type MessageState = MessageInteractionsView['messages'][number];

export function pendingReaction(message: MessageState, input: ReactionSet): MessageState {
  if (
    input.expectedRevision !== message.revision ||
    messageTargetKey(message.target) !== messageTargetKey(input.target)
  )
    return message;
  const reactions = message.reactions.flatMap((reaction) => {
    const mine = reaction.emoji === input.emoji;
    const count = reaction.count + Number(mine) - Number(reaction.mine);
    return count > 0 ? [{ ...reaction, count, mine }] : [];
  });
  if (input.emoji && !reactions.some((reaction) => reaction.mine))
    reactions.push({ emoji: input.emoji, count: 1, mine: true });
  return { ...message, reactions };
}
