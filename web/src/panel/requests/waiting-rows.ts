import { groupTitle, type WorkspaceState } from '@/data';
import { askWords, failureWords } from '../../../../contracts/display/waiting-words.ts';

export type WaitingRow = {
  key: string;
  botId: string;
  botName: string;
  chatId: string;
  card: string;
  target: string;
  title: string;
  at: number | null;
  asks: number;
  groupId?: string;
};
export type WaitingSection = {
  id: 'waiting' | 'unfinished' | 'results';
  heading: string;
  rows: WaitingRow[];
};

export const sectionCount = (section: WaitingSection): number =>
  section.id === 'results'
    ? section.rows.length
    : section.rows.reduce((sum, row) => sum + Math.max(1, row.asks), 0);

const about = (need: string, place: string | null) => (place ? `${need} · ${place}` : need);

function describe(
  kind: string,
  target: string,
  place: string | null,
  replies: number,
  crossing?: string | null,
  body?: string | null,
): string {
  if (kind === 'input' && crossing && target.startsWith('policy-')) return about(crossing, place);
  if (kind === 'input' && body) {
    const clean = body.replace(/\s+/g, ' ').trim();
    if (clean) {
      const lead = target.startsWith('constraint-')
        ? `Proposed rule: “${clean}”`
        : `${askWords(target)}: ${clean}`;
      return about(lead, place);
    }
  }
  if (kind === 'input') return about(askWords(target), place);
  if (kind === 'failure') return about(failureWords(target), place);
  return about(replies === 1 ? 'New reply' : `${replies} new replies`, place);
}

const groupName = (
  group: WorkspaceState['groups'][number],
  bots: ReadonlyMap<string, WorkspaceState['bots'][number]>,
) => groupTitle(group, (id) => bots.get(id)?.name ?? 'A bot');
const threadName = (chat: WorkspaceState['chats'][number], bot: string) =>
  chat.title === bot ? null : chat.title;

const failureReason = (
  item: { kind: string; target: string },
  bot: WorkspaceState['bots'][number],
  chatId: string,
): string | null =>
  item.kind === 'failure' &&
  !item.target.startsWith('job-') &&
  bot.activity?.state === 'failed' &&
  bot.activity.chatId === chatId
    ? bot.activity.label
    : null;

function waitingSections(
  state: Pick<WorkspaceState, 'attention' | 'chats' | 'bots' | 'groups'>,
): WaitingSection[] {
  const sections: WaitingSection[] = [
    { id: 'waiting', heading: 'Waiting on you', rows: [] },
    { id: 'unfinished', heading: 'Didn’t finish', rows: [] },
    { id: 'results', heading: 'Results you haven’t seen', rows: [] },
  ];
  const seen = new Set<string>();
  const replies = new Map<string, { row: WaitingRow; count: number }>();
  const asks = new Map<string, { row: WaitingRow; title: string; liveAt: number | null }>();
  const unreadReplies = new Map(
    (state.attention?.chats ?? []).map((entry) => [entry.chatId, entry.replies]),
  );
  const chats = new Map(state.chats.map((chat) => [chat.id, chat]));
  const bots = new Map(state.bots.map((bot) => [bot.id, bot]));
  const groups = new Map(state.groups.map((group) => [group.id, group]));
  for (const item of state.attention?.items ?? []) {
    const key = `${item.chatId}:${item.target}`;
    const chat = chats.get(item.chatId);
    const bot = chat && bots.get(chat.botId);
    if (!chat || !bot || seen.has(key)) continue;
    seen.add(key);
    const group = chat.groupId ? groups.get(chat.groupId) : undefined;
    const place = group
      ? groupName(group, bots)
      : chat.parentId
        ? threadName(chat, bot.name)
        : null;
    const at = typeof item.at === 'number' && Math.abs(item.at) <= 8.64e15 ? item.at : null;
    if (item.kind === 'escalation') {
      const asked = item.groupId && groups.get(item.groupId);
      if (!asked || !item.reply) continue;
      sections[0]!.rows.push({
        key,
        botId: bot.id,
        botName: bot.name,
        chatId: chat.id,
        card: item.reply,
        target: item.target,
        groupId: asked.id,
        title: `${bot.name} asks you in ${groupName(asked, bots)}`,
        at,
        asks: 1,
      });
      continue;
    }
    const grouped = item.kind === 'result' ? replies.get(chat.id) : undefined;
    if (grouped) {
      grouped.count++;
      grouped.row.title = describe(
        'result',
        item.target,
        place,
        Math.max(grouped.count, unreadReplies.get(chat.id) ?? 0),
      );
      if (at !== null && (grouped.row.at === null || at > grouped.row.at)) grouped.row.at = at;
      continue;
    }
    const groupedInput = item.kind === 'input' && !item.target.startsWith('reconnect-');
    const asked = groupedInput ? asks.get(chat.id) : undefined;
    if (asked) {
      asked.row.asks++;
      if (at !== null && (asked.liveAt === null || at < asked.liveAt)) {
        asked.liveAt = at;
        asked.row.card = item.target;
        asked.row.target = item.target;
        asked.title = describe('input', item.target, place, 1, item.crossing, item.body);
      }
      if (at !== null && (asked.row.at === null || at > asked.row.at)) asked.row.at = at;
      asked.row.title = `${asked.title} · ${asked.row.asks - 1} more after this`;
      continue;
    }
    const section =
      item.kind === 'input' ? sections[0]! : item.kind === 'failure' ? sections[1]! : sections[2]!;
    const row: WaitingRow = {
      key,
      botId: bot.id,
      botName: bot.name,
      chatId: chat.id,
      card: item.target.startsWith('job-')
        ? 'work-status'
        : item.target.startsWith('setup-')
          ? 'setup'
          : item.target,
      target: item.target,
      title:
        failureReason(item, bot, chat.id) ??
        describe(
          item.kind,
          item.target,
          place,
          item.kind === 'result' ? Math.max(1, unreadReplies.get(chat.id) ?? 0) : 1,
          item.crossing,
          item.body,
        ),
      at,
      asks: item.kind === 'input' ? 1 : 0,
    };
    if (item.kind === 'result') replies.set(chat.id, { row, count: 1 });
    if (groupedInput) asks.set(chat.id, { row, title: row.title, liveAt: at });
    section.rows.push(row);
  }
  for (const section of sections)
    section.rows.sort(
      (a, b) => (a.at === null ? 1 : 0) - (b.at === null ? 1 : 0) || (b.at ?? 0) - (a.at ?? 0),
    );
  return sections.filter((section) => section.rows.length);
}

export function botWaitingSections(
  state: Pick<WorkspaceState, 'attention' | 'chats' | 'bots' | 'groups'>,
  botId: string,
): WaitingSection[] {
  return waitingSections(state)
    .filter((section) => section.id !== 'results')
    .map((section) => ({ ...section, rows: section.rows.filter((row) => row.botId === botId) }))
    .filter((section) => section.rows.length);
}
