import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import type { Context } from '@earendil-works/chord/context';
import type { ConversationRecord } from './conversation-record.ts';

type DeskMessage = {
  id: string;
  text: string;
  origin: string;
  runId?: string | null;
  taskChatId?: string | null;
  callId?: string | null;
};

type DeskWrite = {
  wait(context: Context): Promise<{ status: string; entry?: unknown }>;
  abort(context: Context): Promise<unknown>;
};

type QueuedWrite = {
  id: unknown;
  type: string;
  status: string;
  requestId?: string;
  conversationId?: string;
};

const PLACE_ATTEMPTS = 5;
const HEARTBEAT_WRITE = /^desk-message-heartbeat-([0-9a-f-]{36})(-\d)?$/;

type DeskMessageDeps = {
  conversation: (chatId: string) => Promise<{
    submit(request: object, context: Context): Promise<DeskWrite>;
    waitForIdle(context: Context): Promise<void>;
  }>;
  isClearing: (chatId: string) => boolean;
  assistantMessage: (chatId: string, text: string, at: number) => object;
  record: Pick<ConversationRecord, 'delivered'>;
  now: () => number;
};

export function createDeskMessages({
  conversation,
  isClearing,
  assistantMessage,
  record,
  now,
}: DeskMessageDeps) {
  return async (
    chatId: string,
    { id, text, origin, runId = null, taskChatId = null, callId = null }: DeskMessage,
  ) => {
    const at = now();
    const target = await conversation(chatId);
    const entry = {
      kind: 'botroom.schedule-reply',
      data: {
        runId,
        text,
        at,
        taskChatId,
        origin,
        ...(callId ? { callId } : {}),
      },
      model: [assistantMessage(chatId, text, at)],
    };
    for (let attempt = 1; attempt <= PLACE_ATTEMPTS; attempt++) {
      if (isClearing(chatId)) break;
      const requestId = `desk-message-${id}${attempt === 1 ? '' : `-${attempt}`}`;
      const write = await target.submit({ type: 'write', requestId, entry }, ctx);
      await Promise.race([write.wait(ctx), target.waitForIdle(ctx)]);
      await write.abort(ctx);
      const placed = await write.wait(ctx);
      if (placed.status !== 'done' || placed.entry === undefined) continue;
      record.delivered(chatId, { id, text, origin, runId, piEntryId: String(placed.entry) });
      return;
    }
    throw new Error('The message did not reach its conversation.');
  };
}

export async function withdrawWrites(
  queued: readonly QueuedWrite[],
  submission: (id: unknown) => Promise<Pick<DeskWrite, 'abort'> | undefined>,
  matches: (write: QueuedWrite) => boolean,
): Promise<void> {
  for (const write of queued)
    if (write.type === 'write' && write.status === 'queued' && matches(write))
      await (await submission(write.id))?.abort(ctx);
}

export const heartbeatRunOf = ({ requestId }: Pick<QueuedWrite, 'requestId'>) =>
  HEARTBEAT_WRITE.exec(requestId ?? '')?.[1] ?? null;

export type DeskMessages = ReturnType<typeof createDeskMessages>;
