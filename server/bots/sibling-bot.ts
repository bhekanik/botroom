import type { BotRow } from '../store/index.ts';

type SiblingDeps = {
  store: { bot(ref: string): BotRow };
  privacy: {
    ownsBot(account: string, botId: string): boolean;
    botUsableIn(chatId: string, botId: string): boolean;
  };
};

export function siblingBotId(
  { store, privacy }: SiblingDeps,
  scope: { account: string; chatId: string; actingBotId: string },
  ref: unknown,
): string {
  const wanted = typeof ref === 'string' ? ref.trim() : '';
  if (!wanted || wanted === scope.actingBotId) return scope.actingBotId;
  let target: string | null = null;
  try {
    target = store.bot(wanted).id;
  } catch {
    target = null;
  }
  if (target === scope.actingBotId) return target;
  if (
    !target ||
    !privacy.ownsBot(scope.account, scope.actingBotId) ||
    !privacy.ownsBot(scope.account, target)
  )
    throw new Error('Only this bot’s owner can change it.');
  if (!privacy.botUsableIn(scope.chatId, target))
    throw new Error('That bot is not available in this chat.');
  return target;
}
