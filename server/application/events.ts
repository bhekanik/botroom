import { randomUUID } from 'node:crypto';
import type { InvalidationValue } from '../../contracts/index.ts';
import { BotActivity, ChatStatus } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';

type NativeEvent = Readonly<{
  id: number;
  type: string;
  data: Readonly<Record<string, unknown>>;
  accountId: string | null;
  audience?: readonly string[] | null;
}>;
type Source = {
  readonly lastId: number;
  subscribe(
    since: string | null,
    visible: (event: NativeEvent) => boolean,
    listener: (event: NativeEvent) => void,
  ): () => void;
};
type Visibility = {
  chat: (principal: Principal, id: string) => boolean;
  bot: (principal: Principal, id: string) => boolean;
  group: (principal: Principal, id: string) => boolean;
  token?: (principal: Principal, event: NativeEvent) => boolean;
};
const resourceKeys = new Set(['chatId', 'botId', 'groupId', 'jobId', 'runId', 'entryId', 'cardId']);

export function createInvalidationFeed(source: Source, visible: Visibility, epoch = randomUUID()) {
  const position = () => ({ epoch, cursor: String(source.lastId) });
  return {
    position,
    subscribe(
      principal: Principal,
      since: string | null,
      listener: (event: InvalidationValue) => void,
    ) {
      const prefix = `${epoch}:`;
      const cursor =
        since === null
          ? null
          : since.startsWith(prefix) && /^\d{1,16}$/.test(since.slice(prefix.length))
            ? since.slice(prefix.length)
            : 'invalid';
      return source.subscribe(
        cursor,
        (event) => {
          if (event.accountId !== null && event.accountId !== principal.accountId) return false;
          if (event.audience && !event.audience.includes(principal.account)) return false;
          try {
            for (const [key, check] of [
              ['chatId', visible.chat],
              ['botId', visible.bot],
              ['groupId', visible.group],
            ] as const) {
              const id = event.data[key];
              if (id !== undefined && (typeof id !== 'string' || !check(principal, id)))
                return false;
            }
          } catch {
            return false;
          }
          if (visible.token && !visible.token(principal, event)) return false;
          return true;
        },
        (event) => {
          const resources: Record<string, string | number> = {};
          for (const [key, id] of Object.entries(event.data)) {
            if (
              resourceKeys.has(key) &&
              (typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id)))
            )
              resources[key] = id;
          }
          const activity =
            event.type === 'bot.activity' ? BotActivity.safeParse(event.data.activity) : null;
          let shown = false;
          if (activity?.success) {
            try {
              const { chatId, with: teammate } = activity.data;
              shown =
                (chatId == null || visible.chat(principal, chatId)) &&
                (teammate == null || visible.bot(principal, teammate));
            } catch {
              shown = false;
            }
          }
          const tool =
            event.type === 'progress' && typeof event.data.tool === 'string' && event.data.tool
              ? event.data.tool.slice(0, 200)
              : null;
          const key =
            event.type === 'settings.changed' && typeof event.data.key === 'string'
              ? event.data.key.slice(0, 100)
              : null;
          const read =
            event.type === 'attention.changed' &&
            Array.isArray(event.data.read) &&
            event.data.read.length <= 100 &&
            event.data.read.every((id) => Number.isSafeInteger(id) && id > 0)
              ? (event.data.read as number[])
              : null;
          const chat =
            event.type === 'chat.updated' &&
            !principal.token &&
            event.data.account === principal.account
              ? ChatStatus.safeParse(event.data.chat)
              : null;
          const data = {
            ...(shown && activity?.success ? { activity: activity.data } : {}),
            ...(chat?.success ? { chat: chat.data } : {}),
            ...(read?.length ? { read } : {}),
            ...(tool ? { tool } : {}),
            ...(key ? { key } : {}),
          };
          listener({
            type: event.type,
            epoch,
            cursor: String(event.id),
            resources,
            ...(Object.keys(data).length ? { data } : {}),
          });
        },
      );
    },
  };
}
export type InvalidationFeed = ReturnType<typeof createInvalidationFeed>;
