import type { Type as TypeBuilder } from '@earendil-works/pi-ai';
import type { ConnectorToolDeps, ToolFactory } from '../tools.ts';
import { readStarling } from './read.ts';

export function starlingTool<Tool>(
  tool: ToolFactory<Tool>,
  Type: typeof TypeBuilder,
  deps: ConnectorToolDeps,
) {
  const { accountOf, assertPrivate, stopEpochs, store } = deps;
  return tool(
    'starling_read',
    'Read Starling in private chat. List accounts first for accountUid. Settled transactions require from and to in UTC ISO format, at most 31 days apart. Amounts use minor units. Never request a token in chat.',
    Type.Object(
      {
        action: Type.Union([
          Type.Literal('accounts'),
          Type.Literal('balance'),
          Type.Literal('settled_transactions'),
        ]),
        accountUid: Type.Optional(Type.String()),
        from: Type.Optional(Type.String()),
        to: Type.Optional(Type.String()),
      },
      { additionalProperties: false },
    ),
    async (args, _api, ctx, chat, bot, capture) => {
      const account = accountOf(chat);
      const current = () =>
        (stopEpochs.get(chat.id) ?? 0) === capture.stopEpoch &&
        store.run(chat.id)?.id === capture.run.id;
      const denied = { ok: false, error: 'not_authorized' };
      if (!deps.vault || !assertPrivate || !current() || chat.lineage.some((id) => id !== bot.id))
        return denied;
      assertPrivate(account, { chatId: chat.id, botIds: [...chat.lineage, bot.id] });
      const result = await readStarling(deps.vault, { account, botId: bot.id }, args, {
        signal: ctx.abortSignal,
      });
      if (!current() || ctx.abortSignal?.aborted) return denied;
      assertPrivate(account, { chatId: chat.id, botIds: [...chat.lineage, bot.id] });
      return result;
    },
    true,
  );
}
