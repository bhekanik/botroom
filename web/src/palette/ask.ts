import { newRequestId, sendMessage, deskOpen, conversationOf, type WorkspaceState } from '@/data';

let inflight = false;
let pending: { signature: string; requestId: string; chatId: string | null } | null = null;

export class AskBusyError extends Error {
  constructor() {
    super('Already sending.');
    this.name = 'AskBusyError';
  }
}

export async function askBot(
  state: Pick<WorkspaceState, 'chats'>,
  botId: string,
  content: string,
): Promise<string> {
  if (inflight) throw new AskBusyError();
  inflight = true;
  try {
    const signature = JSON.stringify([botId, content]);
    if (pending?.signature !== signature)
      pending = { signature, requestId: newRequestId(), chatId: null };
    const attempt = pending;
    let chatId = attempt.chatId ?? conversationOf(state, botId)?.id ?? null;
    if (!chatId) {
      chatId = (await deskOpen(botId)).chatId;
      attempt.chatId = chatId;
    }
    await sendMessage({ chatId, content, requestId: attempt.requestId });
    if (pending === attempt) pending = null;
    return chatId;
  } finally {
    inflight = false;
  }
}

export function resetAsk() {
  inflight = false;
  pending = null;
}
