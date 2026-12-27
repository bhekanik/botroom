import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import type {
  ConversationId,
  ConversationView,
  EntryRecord,
  Harness,
} from '@earendil-works/pi-durable';
import { CLEARED_ENTRY } from '../store/index.ts';
import type { PiViewState, PiViewValue } from '../conversation/index.ts';

const WINDOW = { min: 1000, max: 2000 };

type ViewSource = Pick<Harness, 'conversation' | 'observeConversation'>;

function appendEntry(active: readonly EntryRecord[], entry: EntryRecord): readonly EntryRecord[] {
  const { head } = entry;
  if (head === undefined) return [...active, entry];
  const kept = active.findIndex((held) => held.head === undefined && held.id >= head);
  return [entry, ...(kept < 0 ? [] : active.slice(kept))];
}

const visible = (entries: readonly EntryRecord[]) =>
  entries.filter((entry) => entry.kind !== CLEARED_ENTRY);

export async function openConversationView(
  harness: ViewSource,
  chatId: string,
): Promise<PiViewState> {
  const conversation = await harness.conversation(chatId as unknown as ConversationId, ctx);
  if (!conversation) throw new Error('Conversation not found.');
  const listeners = new Set<(value: PiViewValue) => void>();
  let latest: ConversationView | null = null;
  let active: readonly EntryRecord[] | null = null;
  let newest = 0;
  let shown: readonly EntryRecord[] = [];
  let value!: PiViewValue;

  const follow = (view: ConversationView) => {
    latest = view;
    if (!active) return;
    const held = newest;
    for (const entry of view.entries.slice(
      view.entries.findLastIndex((listed) => listed.id <= held) + 1,
    )) {
      active = appendEntry(active, entry);
      newest = entry.id;
      shown = visible(active);
    }
    value = { ...view, entries: shown } as unknown as PiViewValue;
  };
  const deliver = (listener: (value: PiViewValue) => void) => {
    try {
      listener(value);
    } catch (error) {
      console.error(`[pi:view] ${(error as Error)?.message || 'listener failed'}`);
    }
  };

  const observation = await harness.observeConversation(
    conversation.id,
    {
      advance: (call) => {
        if (call.kind !== 'value') return;
        follow(call.value);
        if (active) for (const listener of [...listeners]) deliver(listener);
      },
      end: () => listeners.clear(),
    },
    ctx,
    WINDOW,
  );
  try {
    const { entries } = await conversation.context(ctx);
    active = entries;
    shown = visible(entries);
    newest = entries.reduce((last, entry) => Math.max(last, entry.id), 0);
    follow(latest ?? observation.value);
  } catch (error) {
    observation.detach();
    throw error;
  }

  return {
    get value() {
      return value;
    },
    subscribe(listener) {
      listeners.add(listener);
      deliver(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      listeners.clear();
      observation.detach();
    },
  };
}

export function createConversationMonitor({
  harness,
  views,
  watch,
}: {
  harness: () => ViewSource;
  views: Map<string, PiViewState>;
  watch: (id: string, view: PiViewState) => void;
}) {
  const opening = new Map<string, Promise<unknown>>();
  return async function monitor(id: string) {
    if (!views.has(id)) {
      let pending = opening.get(id);
      if (!pending) {
        pending = openConversationView(harness(), id)
          .then((view) => {
            if (views.has(id)) {
              view.dispose();
              return;
            }
            views.set(id, view);
            watch(id, view);
          })
          .finally(() => {
            if (opening.get(id) === pending) opening.delete(id);
          });
        opening.set(id, pending);
      }
      await pending;
    }
    return views.get(id)!.value;
  };
}
