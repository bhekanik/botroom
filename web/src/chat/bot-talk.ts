import type { WorkspaceState } from '@/data';
import type { BotExchange, Row } from '@/transcript';

export function botTalk(
  row: Extract<Row, { kind: 'steps' }>,
  state: WorkspaceState,
  chatId: string | null,
): Extract<Row, { kind: 'bot-talk' }> | null {
  const parent = state.chats.find((chat) => chat.id === chatId);
  const identify = !!parent && !parent.groupId;
  const exchanges = row.steps.flatMap((step): BotExchange[] => {
    const exchange = step.exchange;
    if (!exchange) return [];
    const task = exchange.taskId
      ? state.teammateTasks.find((task) => task.requestId === exchange.taskId)
      : undefined;
    const child = state.chats.find(
      (chat) => chat.id === (task?.childChatId ?? exchange.chatId) && chat.parentId === chatId,
    );
    const target = task?.targetBotId ?? child?.botId ?? exchange.bot;
    const candidate = identify
      ? state.bots.find((bot) => bot.id === target || bot.name === target)
      : undefined;
    const bot =
      candidate && !candidate.access?.groupOnly && !candidate.access?.limited
        ? { id: candidate.id, name: candidate.name }
        : null;
    const status =
      task?.status ??
      (exchange.failed
        ? 'failed'
        : exchange.chatId
          ? 'completed'
          : exchange.settled
            ? 'sent'
            : parent?.busy
              ? 'running'
              : 'cancelled');
    const sent = !!(exchange.taskId || exchange.chatId);
    const replied = !!(exchange.reply || task?.status === 'completed');
    return [
      {
        id: step.id,
        bot,
        status,
        chatId: bot && child?.botId === bot.id ? child.id : null,
        request: bot ? exchange.request : null,
        reply: bot && child && exchange.chatId ? exchange.reply : null,
        count: sent ? 1 + Number(replied) : 0,
      },
    ];
  });
  return exchanges.length ? { kind: 'bot-talk', key: `${row.key}-talk`, exchanges } : null;
}
