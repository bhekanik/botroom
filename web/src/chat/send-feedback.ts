import type { WorkspaceValue } from '@/workspace-context';
import type { useSentText } from './use-sent-text';

export const sendingInto = (
  sending: WorkspaceValue['sending'],
  botId: string | undefined,
  chatId: string | null | undefined,
) => (sending && sending.botId === botId && sending.chatId === chatId ? sending : null);

export function sendFeedback({
  ws: { state, chatId, loadingChat, error, sending },
  botId,
  hasConversation,
  sentText,
}: {
  ws: WorkspaceValue;
  botId: string;
  hasConversation: boolean;
  sentText: ReturnType<typeof useSentText>;
}) {
  const own = sending && sending.botId === botId ? sending : null;
  const sendingHere =
    own && (own.chatId === chatId || (!own.chatId && !chatId)) ? { started: own.started } : null;
  const pendingText =
    own?.text && !hasConversation && (own.chatId === chatId || (loadingChat && !chatId))
      ? own.text
      : null;
  return {
    pendingText,
    feedbackInput: {
      state: loadingChat ? null : state,
      chatId,
      sending: sendingHere,
      acceptedAt: sentText.findLast((send) => send.accepted)?.started ?? null,
      connectionLost: error?.network === true,
      statusProblem: error && !error.network ? error.message : '',
    },
  };
}
