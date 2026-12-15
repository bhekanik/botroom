import {
  askWords,
  asksApproval,
  failureWords,
  waitingWords,
  type GroupRosterValue,
} from '../../contracts/index.ts';

type Signal = NonNullable<GroupRosterValue['signal']>;
type Item = {
  chatId: string;
  kind: string;
  target: string;
  at?: number | null;
  groupId?: unknown;
  reply?: unknown;
};
type Chat = { id: string; botId: string; kind?: string | null; groupId?: string | null };
type Bot = {
  id: string;
  name?: unknown;
  activity?: { state: string; chatId?: string | null; label: string } | null;
  access?: { groupOnly?: boolean } | null;
};
type Wait = { signal: Signal; item: Item; bot: Bot; at: number; order: number };
type RowWaits = { waits: Wait[]; replies: boolean };

export type RosterSignals = {
  bots: Map<string, GroupRosterValue>;
  groups: Map<string, GroupRosterValue>;
  count: number;
};

const PRIORITY: readonly Signal[] = ['approval', 'input', 'failure'];

const signalOf = (item: Item): Signal | null =>
  item.kind === 'input'
    ? asksApproval(item.target)
      ? 'approval'
      : 'input'
    : item.kind === 'escalation'
      ? 'input'
      : item.kind === 'failure'
        ? 'failure'
        : item.kind === 'result'
          ? 'reply'
          : null;

const cardOf = (target: string) =>
  target.startsWith('job-') ? 'work-status' : target.startsWith('setup-') ? 'setup' : target;

const nameOf = (bot: Bot) => (typeof bot.name === 'string' && bot.name ? bot.name : 'A bot');

function wordsOf({ item, bot }: Wait, inGroup: boolean): string {
  if (item.kind === 'escalation') return `${nameOf(bot)} asks you`;
  const words = item.kind === 'failure' ? failureWords(item.target) : askWords(item.target);
  if (inGroup)
    return item.kind === 'failure'
      ? `${nameOf(bot)} ${item.target.startsWith('job-') ? 'has a computer task that didn’t finish' : 'couldn’t finish'}`
      : `${nameOf(bot)} ${words.charAt(0).toLowerCase()}${words.slice(1)}`;
  return item.kind === 'failure' &&
    !item.target.startsWith('job-') &&
    bot.activity?.state === 'failed' &&
    bot.activity.chatId === item.chatId
    ? bot.activity.label
    : words;
}

function rowOf(row: RowWaits, desk: string | null): GroupRosterValue {
  const { waits } = row;
  const signal = PRIORITY.find((kind) => waits.some((wait) => wait.signal === kind)) ?? null;
  if (!signal) return { signal: row.replies ? 'reply' : null, waiting: null };
  const oldest = (list: Wait[]) => [...list].sort((a, b) => a.at - b.at || a.order - b.order)[0]!;
  const shown = oldest(waits.filter((wait) => wait.signal === signal));
  const first = oldest(
    waits.filter((wait) => (signal === 'failure' ? true : wait.signal !== 'failure')),
  );
  const { item } = first;
  const card =
    desk === null
      ? item.kind === 'escalation'
        ? String(item.reply)
        : null
      : item.kind === 'failure' &&
          item.chatId === desk &&
          (row.replies || item.target.startsWith('received-'))
        ? null
        : cardOf(item.target);
  return {
    signal,
    waiting: {
      label: waitingWords(wordsOf(shown, desk === null), waits.length),
      count: waits.length,
      chatId: item.chatId,
      card,
    },
  };
}

export function rosterSignals({
  items = [],
  chats = [],
  bots = [],
  groups = [],
}: {
  items?: readonly Item[];
  chats?: readonly Chat[];
  bots?: readonly Bot[];
  groups?: readonly { id: string }[];
}): RosterSignals {
  const botOf = new Map(bots.map((bot) => [bot.id, bot]));
  const chatOf = new Map(chats.map((chat) => [chat.id, chat]));
  const groupIds = new Set(groups.map((group) => group.id));
  const botRows = new Map<string, RowWaits>();
  const groupRows = new Map<string, RowWaits>();
  const seen = new Set<string>();
  let order = 0;
  const rowFor = (rows: Map<string, RowWaits>, id: string) => {
    const row = rows.get(id) ?? { waits: [], replies: false };
    rows.set(id, row);
    return row;
  };
  for (const item of items) {
    const chat = chatOf.get(item.chatId);
    const bot = chat && botOf.get(chat.botId);
    const signal = signalOf(item);
    const key = `${item.chatId}:${item.target}`;
    if (!chat || !bot || !signal || seen.has(key)) continue;
    seen.add(key);
    const groupId = item.kind === 'escalation' ? item.groupId : chat.groupId;
    if (signal === 'reply') {
      if (!groupId && chat.kind === 'desk' && !bot.access?.groupOnly)
        rowFor(botRows, bot.id).replies = true;
      continue;
    }
    if (typeof groupId === 'string' && groupId) {
      if (!groupIds.has(groupId) || (item.kind === 'escalation' && !item.reply)) continue;
    } else if (item.kind === 'escalation' || bot.access?.groupOnly) continue;
    const row =
      typeof groupId === 'string' && groupId ? rowFor(groupRows, groupId) : rowFor(botRows, bot.id);
    const at = Number.isFinite(item.at) ? item.at! : Infinity;
    row.waits.push({ signal, item, bot, at, order: order++ });
  }
  const desks = new Map(
    chats.filter((chat) => chat.kind === 'desk').map((chat) => [chat.botId, chat.id]),
  );
  const projected = {
    bots: new Map([...botRows].map(([id, row]) => [id, rowOf(row, desks.get(id) ?? '')])),
    groups: new Map([...groupRows].map(([id, row]) => [id, rowOf(row, null)])),
  };
  return {
    ...projected,
    count: [...projected.bots.values(), ...projected.groups.values()].reduce(
      (sum, row) => sum + (row.waiting?.count ?? 0),
      0,
    ),
  };
}
