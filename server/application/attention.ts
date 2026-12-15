import type { z } from 'zod';
import {
  AttentionPresentInput,
  AttentionQuery,
  AttentionRead,
  AttentionReadThroughInput,
  AttentionReceiptInput,
  AttentionSeenInput,
  ReadThroughReceipt,
  AttentionSaved,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, requireBot, tokenMay } from '../access/index.ts';

type EventRow = {
  id: number;
  chatId: string;
  messageKey: string;
  kind: string;
  timestamp?: number | null;
};
export type AttentionRecord = {
  context: string;
  chats: {
    chatId: string;
    botId: string;
    unread: number;
    replies: number;
    failures: number;
    pending: number;
    actionable: number;
  }[];
  items: {
    chatId: string;
    kind: string;
    target: string;
    eventId?: number;
    at?: number | null;
    crossing?: string;
    body?: string | null;
    priority?: 'urgent' | 'normal' | 'passive';
  }[];
  unread: EventRow[];
  received: EventRow[];
};

export type AttentionDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  read: (
    principal: Principal,
    selected: string | null,
    windowFirst: string | null,
  ) => Promise<AttentionRecord>;
  canSeeChat: (principal: Principal, chatId: string) => boolean;
  botOfChat: (chatId: string) => string | null;
  receipt: (principal: Principal, input: { chatId: string; eventIds: number[] }) => unknown;
  readThrough: (
    principal: Principal,
    input: {
      through: number;
      chatId?: string | undefined;
      groups?: { groupId: string; through: number; replyAt: number }[] | undefined;
    },
  ) => unknown;
  seen: (principal: Principal, input: { chatId: string; runId: string }) => unknown;
  present: (principal: Principal, input: { chatId: string | null; viewId: string }) => unknown;
};

const BAD_BODY: Record<string, string> = {
  receipt: 'Send {chatId, context, eventIds}: 1 to 100 event ids.',
  readThrough:
    'Send {through, context, chatId?, groups?}: groups lists {groupId, through, replyAt} as the page showed them.',
  seen: 'Send {chatId, runId, context}.',
  present: 'Send {chatId, viewId, context}: the chat the view shows, or null.',
};
const gone = () => new ApplicationFailure('not_found', 'Chat not found.');

function failure(error: unknown): never {
  if (error instanceof ApplicationFailure) throw error;
  const code = (error as { code?: unknown })?.code;
  const message =
    error instanceof Error && error.message ? error.message : 'Botroom could not do that.';
  if (error instanceof Error && error.name === 'Error' && code === undefined)
    throw new ApplicationFailure('invalid_input', message);
  throw error;
}

export function createAttentionApplication(deps: AttentionDependencies) {
  async function session(principal: Principal) {
    await deps.assertPrincipal(principal);
    if (principal.token)
      throw new ApplicationFailure('operation_denied', 'A token cannot do this. Do it in the app.');
  }
  const current = (principal: Principal, context: string, then: string) => {
    if (context !== principal.context)
      throw new ApplicationFailure(
        'stale_cursor',
        `Account session changed. Refresh before ${then}.`,
      );
  };
  const seeChat = (principal: Principal, chatId: string) => {
    if (!deps.canSeeChat(principal, chatId)) throw gone();
  };
  const parse = <S extends z.ZodType>(schema: S, input: unknown, key: string): z.output<S> => {
    const result = schema.safeParse(input);
    if (!result.success)
      throw new ApplicationFailure('invalid_input', BAD_BODY[key] ?? 'Unsupported request.');
    return result.data;
  };
  const event = (row: EventRow) => ({
    eventId: row.id,
    chatId: row.chatId,
    messageKey: row.messageKey,
    kind: row.kind,
    at: typeof row.timestamp === 'number' && Number.isFinite(row.timestamp) ? row.timestamp : null,
  });

  return {
    async readAttention(principal: Principal, query: Record<string, string>) {
      const parsed = AttentionQuery.safeParse(query);
      if (!parsed.success)
        throw new ApplicationFailure(
          'invalid_input',
          'Send ?chat=<id>&window=<first entry id>, or nothing.',
        );
      await deps.assertPrincipal(principal);
      const { chat = null, window = null } = parsed.data;
      if (chat !== null) {
        requireBot(principal, 'read', deps.botOfChat(chat), 'Chat');
        seeChat(principal, chat);
      }
      const record = await deps.read(principal, chat, window);
      await deps.assertPrincipal(principal);
      const token = principal.token;
      const named = (botId: string | null | undefined) => !token || tokenMay(token, 'read', botId);
      const items = token
        ? record.items.filter((item) => named(deps.botOfChat(item.chatId)))
        : record.items;
      return AttentionRead.parse({
        context: record.context,
        chats: record.chats.filter((row) => named(row.botId)),
        items: items.map((item) => ({ ...item, at: item.at ?? null })),
        unread: record.unread.map(event),
        received: record.received.map(event),
      });
    },
    async leaveReceipt(principal: Principal, input: unknown) {
      const { context, ...change } = parse(AttentionReceiptInput, input, 'receipt');
      await session(principal);
      current(principal, context, 'reading');
      seeChat(principal, change.chatId);
      try {
        return AttentionSaved.parse(deps.receipt(principal, change));
      } catch (error) {
        return failure(error);
      }
    },
    async readThrough(principal: Principal, input: unknown) {
      const { context, ...change } = parse(AttentionReadThroughInput, input, 'readThrough');
      await session(principal);
      current(principal, context, 'reading');
      if (change.chatId !== undefined) seeChat(principal, change.chatId);
      try {
        return ReadThroughReceipt.parse(deps.readThrough(principal, change));
      } catch (error) {
        return failure(error);
      }
    },
    async markSeen(principal: Principal, input: unknown) {
      const { context, ...change } = parse(AttentionSeenInput, input, 'seen');
      await session(principal);
      current(principal, context, 'continuing');
      seeChat(principal, change.chatId);
      try {
        return AttentionSaved.parse(deps.seen(principal, change));
      } catch (error) {
        return failure(error);
      }
    },
    async reportPresence(principal: Principal, input: unknown) {
      const { context, ...change } = parse(AttentionPresentInput, input, 'present');
      await session(principal);
      current(principal, context, 'continuing');
      if (change.chatId !== null) seeChat(principal, change.chatId);
      try {
        return AttentionSaved.parse(deps.present(principal, change));
      } catch (error) {
        return failure(error);
      }
    },
  };
}
export type AttentionApplication = ReturnType<typeof createAttentionApplication>;
