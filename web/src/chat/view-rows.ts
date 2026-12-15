import type { WorkspaceState } from '@/data';
import { stepCounts, type Row, type Step } from '@/transcript';
import {
  cardOutcome,
  visibleIn,
  type CardOutcome,
  type RowFact,
  type View,
} from '../../../contracts/display/default-view.ts';
import { blockedCrossing } from '@/trust';
import { roleChange } from './cards/approval-words';
import { botTalk } from './bot-talk';
import { helperAsked } from './helper-asked';
import { detailOf } from './how-was-this-done';

export function outcomeOf(row: Extract<Row, { kind: 'card' }>, state: WorkspaceState): CardOutcome {
  const card = row.card;
  if (card.kind === 'approval') {
    const found = state.approvals.find((a) => a.id === card.id);
    return found
      ? cardOutcome({
          status: found.status,
          checkFailed: found.status === 'pending' && !!found.checkError,
        })
      : 'pending';
  }
  if (card.kind === 'policy') {
    const found = state.policyCards.find((p) => p.id === card.id);
    if (!found) return 'pending';
    return cardOutcome({
      status: found.status,
      blocked: !!blockedCrossing(found),
      granted: found.payload.granted === true,
      remembered: found.payload.remembered === true || !!roleChange(found, state.bots),
      answered: found.status === 'answered',
    });
  }
  return 'answered';
}

type Context = { chatId: string | null; waiting: boolean; resumedSetup: boolean };

function factOf(row: Row, state: WorkspaceState, context: Context): RowFact {
  if (row.kind === 'notification' && row.record) return { kind: 'work' };
  if (row.kind !== 'card') return { kind: row.kind };
  const outcome = outcomeOf(row, state);
  const paused = row.card.kind === 'setup' && row.card.mode !== 'full' && !context.resumedSetup;
  return { kind: 'card', outcome, waiting: context.waiting, paused };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function durationWords(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < 1000) return null;
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = Math.round(ms / 60_000);
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

function workSummary(
  span: readonly Row[],
  steps: readonly Step[],
  working: boolean,
  askedIso: string | null,
): string {
  const lastReply = span.findLast((row) => row.kind === 'bot' && !row.wake && row.date);
  const ms =
    askedIso && lastReply?.kind === 'bot' && lastReply.date
      ? Date.parse(lastReply.date.iso) - Date.parse(askedIso)
      : NaN;
  const counts = stepCounts(steps);
  const made = span.filter((row) => row.kind === 'page' || row.kind === 'html').length;
  const parts = [
    working ? 'Working' : `Worked${durationWords(ms) ? ` for ${durationWords(ms)}` : ''}`,
    ...(counts ? [counts.charAt(0).toLowerCase() + counts.slice(1)] : []),
    ...(made ? [`made ${plural(made, 'thing', 'things')}`] : []),
  ];
  return parts.join(' · ');
}

export function rowsForView(
  rows: readonly Row[],
  state: WorkspaceState,
  view: View,
  options: { chatId: string | null; resumedSetup: boolean },
): Row[] {
  const chat = state.chats.find((c) => c.id === options.chatId);
  const context: Context = {
    chatId: options.chatId,
    waiting: !!chat?.busy,
    resumedSetup: options.resumedSetup,
  };
  const out: Row[] = [];
  let at = 0;
  while (at < rows.length) {
    let end = at + 1;
    while (end < rows.length && rows[end]!.kind !== 'user') end++;
    const head = rows[at]!.kind === 'user' ? [rows[at]!] : [];
    const span = rows.slice(at, end);
    const first = head[0];
    const askedIso = first?.kind === 'user' ? (first.date?.iso ?? null) : null;
    const body = rows.slice(at + head.length, end);
    if (!chat?.groupId)
      out.push(...head.filter((row) => visibleIn(view, factOf(row, state, context))));
    out.push(...requestRows(body, span, askedIso, state, view, context));
    at = end;
  }
  return chat?.groupId
    ? out.filter(
        (row, index) =>
          row.kind !== 'day' || (index < out.length - 1 && out[index + 1]?.kind !== 'day'),
      )
    : out;
}

function requestRows(
  body: readonly Row[],
  span: readonly Row[],
  askedIso: string | null,
  state: WorkspaceState,
  view: View,
  context: Context,
): Row[] {
  const folded = (row: Row) =>
    view === 'nerd' &&
    (row.kind === 'steps' ||
      row.kind === 'cost' ||
      row.kind === 'sources' ||
      (row.kind === 'card' &&
        outcomeOf(row, state) === 'allowed' &&
        (row.card.kind === 'approval' || row.card.kind === 'policy')));
  const kept: Row[] = [];
  let firstFolded = -1;
  const steps: Step[] = [];
  let working = false;
  for (const row of body) {
    if (row.kind === 'steps') {
      steps.push(...row.steps);
      if (!row.finished) working = true;
      const talk = botTalk(row, state, context.chatId);
      if (talk) kept.push(talk);
      kept.push(
        ...helperAsked(row, state).filter((asked) =>
          visibleIn(view, factOf(asked, state, context)),
        ),
      );
      if (row.steps.some((s) => s.search?.status === 'no_key'))
        kept.push({
          kind: 'search-setup',
          key: `${row.key}-search-setup`,
          resumable: row.steps.some(
            (s) => s.search?.status === 'no_key' && s.search.resumable === true,
          ),
        });
    }
    if (folded(row)) {
      if (firstFolded < 0) firstFolded = kept.length;
      continue;
    }
    if (row.kind === 'steps') continue;
    if (visibleIn(view, factOf(row, state, context))) kept.push(row);
  }
  if (view !== 'nerd' || firstFolded < 0) return kept;
  const detail = detailOf(span, null, state);
  const work: Row = {
    kind: 'work',
    key: `work-${body.find((row) => row.kind === 'steps' || row.kind === 'cost')?.key ?? body[0]!.key}`,
    detail,
    summary: workSummary(span, steps, working, askedIso),
    working,
  };
  let place = kept.findLastIndex((row) => row.kind === 'bot' && !row.wake);
  if (place < 0 || place < firstFolded) place = firstFolded;
  while (place > 0 && (kept[place - 1]!.kind === 'html' || kept[place - 1]!.kind === 'page'))
    place--;
  kept.splice(place, 0, work);
  return kept;
}
