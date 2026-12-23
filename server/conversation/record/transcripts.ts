import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { coordinatorInput, OUTCOME_REPAIR_NOTICE } from '../../../contracts/index.ts';
import { messageTargets } from './message-targets.ts';
import { CLEARED_ENTRY } from '../../store/index.ts';
import type { Store } from '../../store/index.ts';
import type { PiEntry } from './pi-entry.ts';
import { sentFileKey, sentFiles } from './sent-files.ts';

type ChatView = { entries?: PiEntry[] | null };
type PiConversationReader = {
  entries(
    query: { order: 'ascending'; maxEntryId: number },
    limit: number,
    cursor: unknown,
    context: typeof ctx,
  ): Promise<{ items: PiEntry[]; next?: unknown }>;
};
type HeldHistory = { before: number; entries: PiEntry[] };
type RunOriginRow = { runId: string; source: string };
export type TranscriptDeps<View extends ChatView> = {
  store: Pick<Store, 'db'>;
  monitor: (chatId: string) => Promise<View> | View;
  conversation: (chatId: string) => Promise<PiConversationReader> | PiConversationReader;
};

export function createTranscripts<View extends ChatView>({
  store,
  monitor,
  conversation,
}: TranscriptDeps<View>) {
  const HISTORIES_HELD = 4;
  const histories = new Map<string, HeldHistory>();
  async function historyBefore(id: string, entry: number): Promise<PiEntry[]> {
    const held = histories.get(id);
    if (held?.before === entry) {
      histories.delete(id);
      histories.set(id, held);
      return held.entries;
    }
    const pi = await conversation(id);
    const entries: PiEntry[] = [];
    let cursor: unknown;
    do {
      const page = await pi.entries(
        { order: 'ascending', maxEntryId: entry - 1 },
        200,
        cursor,
        ctx,
      );
      entries.push(
        ...page.items.filter(
          (item) => item.kind !== 'pi.compaction' && item.kind !== CLEARED_ENTRY,
        ),
      );
      cursor = page.next;
    } while (cursor);
    histories.set(id, { before: entry, entries });
    while (histories.size > HISTORIES_HELD) histories.delete(histories.keys().next().value!);
    return entries;
  }
  async function transcript(id: string) {
    const view = await monitor(id);
    const current = (view.entries ?? []).filter((entry) => entry.kind !== 'pi.compaction');
    const ids = current.map((entry) => Number(entry.id));
    if (!ids.length || !ids.every(Number.isSafeInteger)) return chatTranscript(id, view);
    const first = Math.min(...ids);
    const before = first > 1 ? await historyBefore(id, first) : [];
    return chatTranscript(id, { ...view, entries: [...before, ...current] });
  }
  async function rawEntries(id: string): Promise<PiEntry[]> {
    const view = await monitor(id);
    const current = (view.entries ?? []).filter((entry) => entry.kind !== 'pi.compaction');
    const ids = current.map((entry) => Number(entry.id));
    if (!ids.length || !ids.every(Number.isSafeInteger)) return current;
    const first = Math.min(...ids);
    return [...(first > 1 ? await historyBefore(id, first) : []), ...current];
  }
  function chatTranscript(id: string, view: View) {
    const origins = new Map<string | undefined, string>(
      (
        store.db
          .prepare(`SELECT o.runId,o.source FROM run_origins o
      JOIN runs r ON r.id=o.runId WHERE r.chatId=?`)
          .all(id) as RunOriginRow[]
      ).map((row) => [row.runId, row.source]),
    );
    const files = sentFiles(store.db, id);
    return {
      ...view,
      entries: messageTargets(
        (view.entries ?? []).map((entry) => {
          if (entry.kind !== 'botroom.input' && entry.kind !== 'botroom.steer') return entry;
          if (entry.kind === 'botroom.input') {
            const source = origins.get(entry.data?.runId);
            const internal = source ? source !== 'owner' : coordinatorInput(entry);
            if (internal) {
              const keepPreviousReply =
                entry.data?.continues &&
                entry.model?.some(
                  (message) =>
                    message.role === 'user' &&
                    (typeof message.content === 'string'
                      ? message.content.includes(OUTCOME_REPAIR_NOTICE)
                      : message.content?.some(
                          (part) =>
                            part.type === 'text' && part.text?.includes(OUTCOME_REPAIR_NOTICE),
                        )),
                );
              return {
                ...entry,
                data: {
                  ...entry.data,
                  coordinator: true,
                  ...(keepPreviousReply ? { keepPreviousReply: true } : {}),
                },
                model: [],
              };
            }
          }
          if (typeof entry.data?.token !== 'string') return entry;
          const attachments = entry.data.runId
            ? files.get(sentFileKey(entry.data.runId, entry.data.token))
            : undefined;
          const marker = `Attached private sources (${entry.data.token}): `;
          return {
            ...entry,
            ...(attachments ? { data: { ...entry.data, attachments } } : {}),
            model: entry.model!.map((message) => {
              const parts = message.content;
              if (
                message.role !== 'user' ||
                !Array.isArray(parts) ||
                parts.length !== 2 ||
                parts[0]?.type !== 'text' ||
                parts[1]?.type !== 'text' ||
                typeof parts[1].text !== 'string' ||
                !parts[1].text.startsWith(marker)
              )
                return message;
              return { ...message, content: [parts[0]] };
            }),
          };
        }),
      ),
    };
  }
  return { histories, transcript, rawEntries };
}
