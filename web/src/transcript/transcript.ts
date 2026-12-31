import { deliveredFile, placeComputerFiles } from './computer-file-rows';
import {
  panelSnapshot,
  dateInfo,
  SteeringInboxSchema,
  runCostLine,
  type DateInfo,
  type Message,
  type WorkspaceState,
} from '@/data';
import { liveText, textOf } from './work';
import { runSources, type SearchView } from './web-search';
import { htmlCardOf } from './html-cards';
import { pageCallOf } from './page-calls';
import { messageKeys } from './transcript-messages';
import { unreadItemEventsForChat } from './unread-landing';
import { askQueue, chatCards, liveSetupMode, waitingCards, type Placed } from './transcript-cards';
import { foldTaskResult, step } from './transcript-steps';
import type { Row, Step } from './transcript-rows';

const dates = new Map<string, DateInfo | null>();
function dateOf(timestamp: number | null, zone: string | null): DateInfo | null {
  const key = `${zone}|${timestamp}|${Math.floor(Date.now() / 60_000)}`;
  let found = dates.get(key);
  if (found === undefined) {
    if (dates.size > 5000) dates.clear();
    found = dateInfo(timestamp, zone);
    dates.set(key, found);
  }
  return found;
}

export function latestRows(rows: readonly Row[]): { reply: string | null; own: string | null } {
  let reply: string | null = null,
    failed = false;
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind === 'user' && !row.superseded) return { reply, own: row.key };
    if (row.kind === 'failure') failed = true;
    else if (row.kind === 'bot' && !row.superseded && !row.wake && reply === null && !failed)
      reply = row.key;
  }
  return { reply, own: null };
}

function notificationLabel(text: string): string {
  return text.includes('Permission decision')
    ? 'Permission decision result'
    : text.includes('Intent answer')
      ? 'Task answer result'
      : text.includes('Credential saved')
        ? 'Credential saved'
        : text.includes('Microsoft To Do operation')
          ? 'Microsoft To Do result'
          : text.includes('Wake result for')
            ? 'Wake result'
            : text.includes('Worker job ')
              ? 'Worker task result'
              : 'Native task result';
}

const HANDOFF_LABEL = 'Continued from a handoff note';
export function buildTranscript(
  state: WorkspaceState,
  chatId: string,
  botId: string,
  newMessagesKey: string | null,
  grantTarget?: string,
  dismissed?: ReadonlySet<string>,
): Row[] {
  const zone = state.settings.timezone;
  const messages = messageKeys(state.view);
  const results = new Map<string, Message>();
  for (const m of messages)
    if (m.role === 'toolResult' && m.toolCallId) results.set(m.toolCallId, m);
  const received = new Map(
    [
      ...unreadItemEventsForChat(state.attention, chatId),
      ...(state.view?.receipts ?? []),
      ...(state.attention?.received ?? []),
    ].map((e) => [e.messageKey, e.id]),
  );
  const children = state.chats.filter((c) => c.parentId === chatId);

  const unloadedBefore = state.view?.window?.hasEarlier
    ? (messages.find((m) => m.timestamp !== null)?.timestamp ?? null)
    : null;
  const waiting = unloadedBefore === null ? null : waitingCards(state);
  const placed = chatCards(state, chatId);
  const queue = askQueue(state, chatId, placed, dismissed);
  if (grantTarget && queue.live && queue.waiting.includes(grantTarget)) {
    queue.waiting = [queue.live, ...queue.waiting.filter((key) => key !== grantTarget)];
    queue.live = grantTarget;
  }
  const behind = new Set(queue.waiting);
  const pendingCards = placed
    .filter((card) => !behind.has(card.key))
    .flatMap((card) =>
      unloadedBefore === null || card.created === null || card.created >= unloadedBefore
        ? [card]
        : waiting!.has(card.key)
          ? [{ ...card, created: null }]
          : [],
    )
    .sort((a, b) => (a.created ?? Infinity) - (b.created ?? Infinity));
  const rows: Row[] = [];
  const cardRow = (card: Placed): Row =>
    card.key === queue.live && behind.size
      ? { kind: 'card', key: card.key, card: card.ref, more: behind.size }
      : { kind: 'card', key: card.key, card: card.ref };
  const flushCards = (before: number | null) => {
    while (
      pendingCards.length &&
      before !== null &&
      pendingCards[0]!.created !== null &&
      pendingCards[0]!.created < before
    ) {
      const card = pendingCards.shift()!;
      closeGroup();
      dayOf(card.created);
      rows.push(cardRow(card));
    }
  };

  const chat = state.chats.find((c) => c.id === chatId);
  const running =
    chat?.lastRunStatus === 'running' && chat.runStarted !== null ? chat.runStarted : null;
  const pendingCosts = state.runCosts
    .filter(
      (cost) =>
        (running === null || cost.started < running) &&
        (unloadedBefore === null || cost.at >= unloadedBefore) &&
        runCostLine(cost) !== null,
    )
    .sort((a, b) => a.at - b.at);
  const pushCosts = (batch: typeof pendingCosts) => {
    const metered = batch.flatMap((cost) =>
      cost.amountMicros === null ? [] : [cost.amountMicros],
    );
    const text = runCostLine({
      amountMicros: metered.length ? metered.reduce((sum, micros) => sum + micros, 0) : null,
      tokens: batch.reduce((sum, cost) => sum + cost.tokens, 0),
      local: batch.every((cost) => cost.local === true),
    });
    const runIds = batch.map((cost) => cost.runId);
    if (!text || !metered.length) return;
    closeGroup();
    dayOf(batch[0]!.at);
    rows.push({ kind: 'cost', key: `cost-${runIds[0]}`, runIds, text });
  };
  const flushCosts = (before: number | null) => {
    let count = 0;
    while (before !== null && count < pendingCosts.length && pendingCosts[count]!.at < before)
      count++;
    if (count) pushCosts(pendingCosts.splice(0, count));
  };

  type PendingWake = {
    index: number;
    text: string;
    id: string | null;
    reply: string | null;
    at: number | null;
  };
  const pendingWakes: PendingWake[] = (state.wakeResults ?? [])
    .map((text, index) => {
      const rawAt = state.wakeResultTimes?.[index];
      const at = typeof rawAt === 'number' && Number.isFinite(rawAt) ? rawAt : null;
      return {
        index,
        text,
        id: state.wakeResultIds?.[index] ?? null,
        reply: state.wakeReplies?.[index] ?? null,
        at,
      };
    })
    .filter((wake) => unloadedBefore === null || wake.at === null || wake.at >= unloadedBefore)
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  const pushWake = (wake: PendingWake) => {
    if (wake.at !== null) {
      flushCosts(wake.at);
      flushCards(wake.at);
    }
    closeGroup();
    if (wake.at !== null) dayOf(wake.at);
    const anchor = wake.id ? { anchor: `entry-${wake.id}` } : {};
    if (wake.reply)
      rows.push({
        kind: 'bot',
        key: `wake-reply-${wake.index}`,
        text: wake.reply,
        date: wake.at === null ? null : dateOf(wake.at, zone),
        receivedId: null,
        runStart: true,
        wake: true,
        ...anchor,
      });
    rows.push({
      kind: 'notification',
      key: `wake-${wake.index}`,
      label: notificationLabel(wake.text),
      text: wake.text,
      record: true,
      ...(wake.reply ? {} : anchor),
    });
    lastBotRow = false;
  };
  const flushWakes = (before: number | null) => {
    while (
      pendingWakes.length &&
      before !== null &&
      pendingWakes[0]!.at !== null &&
      pendingWakes[0]!.at < before
    ) {
      pushWake(pendingWakes.shift()!);
    }
  };

  const searches = new Map<string, (SearchView | null)[]>();
  const replyRun = new Map<string, string>();
  let lastDay: string | undefined;
  let group: Step[] | null = null;
  let groupKey = '';
  let lastBotRow = false;
  let recentWork =
    state.recentWork && (state.recentWork.conversations.length || state.recentWork.memories.length)
      ? state.recentWork
      : null;
  const closeGroup = () => {
    if (group?.length) rows.push({ kind: 'steps', key: groupKey, steps: group, finished: true });
    group = null;
  };
  const dayOf = (timestamp: number | null) => {
    const date = timestamp === null ? null : dateOf(timestamp, zone);
    if (!date || date.key === lastDay) return;
    closeGroup();
    rows.push({ kind: 'day', key: `day-${date.key}`, label: date.label, zone: date.zone });
    lastDay = date.key;
    lastBotRow = false;
  };

  for (const msg of messages) {
    const text = textOf(msg.content);
    if (msg.role === 'handoff') {
      closeGroup();
      if (text)
        rows.push({
          kind: 'notification',
          key: `handoff-${msg.messageKey}`,
          label: HANDOFF_LABEL,
          text,
        });
      lastBotRow = false;
      continue;
    }
    const date =
      (msg.role === 'user' || msg.role === 'assistant') &&
      ((text && !msg.quiet) || msg.errorMessage)
        ? dateOf(msg.timestamp, zone)
        : null;
    if (msg.role === 'user' && text) {
      flushWakes(msg.timestamp);
      flushCosts(msg.timestamp);
      flushCards(msg.timestamp);
    } else if (
      msg.role === 'assistant' &&
      !group &&
      (date !== null || msg.content.some((c) => c.type === 'toolCall'))
    ) {
      flushWakes(msg.timestamp);
    }
    if (msg.messageKey === newMessagesKey) {
      closeGroup();
      rows.push({ kind: 'new-messages', key: 'new-messages' });
    }
    if (date) dayOf(msg.timestamp);
    if (msg.role === 'user' && text) {
      closeGroup();
      if (msg.retried) {
        lastBotRow = false;
        continue;
      }
      rows.push({
        kind: 'user',
        key: msg.messageKey,
        text,
        date,
        entryId: msg.entryId,
        messageTarget: msg.messageTarget,
        replyTo: msg.replyTo,
        superseded: msg.superseded,
        edited: msg.edited,
        ...(msg.sentFiles ? { files: msg.sentFiles } : {}),
        ...(msg.anchor ? { anchor: msg.anchor } : {}),
      });
      if (recentWork && msg.runId === recentWork.runId) {
        rows.push({
          kind: 'recent-work',
          key: `recent-work-${recentWork.runId}`,
          brief: recentWork,
        });
        recentWork = null;
      }
      lastBotRow = false;
      continue;
    }
    if (msg.role !== 'assistant') continue;
    const receivedId = received.get(msg.messageKey) ?? null;
    if (text && !msg.quiet) {
      closeGroup();
      rows.push({
        kind: 'bot',
        key: msg.messageKey,
        text,
        date,
        receivedId,
        runStart: !lastBotRow,
        entryId: msg.entryId,
        messageTarget: msg.messageTarget,
        superseded: msg.superseded,
        media: msg.media,
        favicons: msg.favicons,
        provenance: msg.provenance,
        runId: msg.runId,
        model: msg.provider && msg.model ? { provider: msg.provider, id: msg.model } : null,
        ...(msg.callSummaryId ? { callSummaryId: msg.callSummaryId } : {}),
        ...(msg.anchor ? { anchor: msg.anchor } : {}),
      });
      if (msg.runId) replyRun.set(msg.messageKey, msg.runId);
      lastBotRow = true;
      if (msg.stopReason === 'aborted' && !msg.errorMessage)
        rows.push({ kind: 'stopped', key: `s-${msg.messageKey}`, latest: false });
    }
    if (msg.errorMessage) {
      closeGroup();
      const cause = rows.at(-1);
      if (cause?.kind === 'failure' && msg.failure?.kind === 'restart')
        rows[rows.length - 1] = { ...cause, text: `${cause.text}\n${msg.errorMessage}` };
      else
        rows.push({
          kind: 'failure',
          key: `f-${msg.messageKey}`,
          text: msg.errorMessage,
          date,
          receivedId: text ? null : receivedId,
          failure: msg.failure ? { kind: msg.failure.kind, text: msg.failure.text } : null,
          latest: false,
          ended: false,
          recovering: false,
        });
      lastBotRow = false;
    }
    let groups = 0;
    for (const call of msg.content.filter((c) => c.type === 'toolCall')) {
      if (call.name === 'save_to_library' && call.id) {
        const file = deliveredFile(results.get(call.id), panelSnapshot(state).artifacts);
        if (file) {
          closeGroup();
          rows.push({ kind: 'file', key: 'delivery-' + call.id, file });
          continue;
        }
      }
      const card = htmlCardOf(call, results.get(call.id ?? ''));
      if (card && call.id) {
        closeGroup();
        rows.push({
          kind: 'html',
          key: `html-${call.id}`,
          callId: call.id,
          entryId: msg.entryId,
          ...card,
        });
        continue;
      }
      const madePage = pageCallOf(call, results.get(call.id ?? ''));
      if (madePage && call.id) {
        closeGroup();
        rows.push({ kind: 'page', key: `page-${call.id}`, ...madePage });
        continue;
      }
      if (!group) {
        group = [];
        groupKey = groups++
          ? `steps-${msg.messageKey}-${call.id ?? groups}`
          : `steps-${msg.messageKey}`;
      }
      const made = step(call, results.get(call.id ?? ''), state, chatId, children);
      group.push(made);
      if (made.search && msg.runId)
        searches.set(msg.runId, [...(searches.get(msg.runId) ?? []), made.search]);
    }
  }
  placeSources(rows, searches, replyRun);
  const live = liveText(state.view);
  if (group) {
    const open: Step[] = group;
    group = null;
    rows.push({ kind: 'steps', key: groupKey, steps: open, finished: !chat?.busy || !!live });
  }
  while (pendingWakes.length && pendingWakes[0]!.at !== null) pushWake(pendingWakes.shift()!);
  if (pendingCosts.length) pushCosts(pendingCosts.splice(0));
  while (pendingWakes.length) pushWake(pendingWakes.shift()!);
  const inbox = SteeringInboxSchema.safeParse(state.view?.docs['pi.inbox']);
  if (inbox.success)
    for (const item of inbox.data.items) {
      const queuedText =
        typeof item.content === 'string'
          ? item.content
          : (item.content.find((part) => part.type === 'text' && typeof part.text === 'string')
              ?.text ?? '');
      rows.push({
        kind: 'queued-user',
        key: `queued-${chatId}-${item.id}`,
        text: queuedText,
        replyTo: item.entry.data.replyTo,
      });
    }
  if (state.conversationGoals?.items.length)
    rows.push({ kind: 'goals', key: `goals-${chatId}`, goals: state.conversationGoals });
  for (const card of pendingCards) rows.push(cardRow(card));
  if (live) rows.push({ kind: 'live', key: 'live', text: live });
  const end = rows.findLastIndex(
    (row) =>
      (row.kind === 'bot' && !row.wake) ||
      row.kind === 'failure' ||
      row.kind === 'user' ||
      row.kind === 'stopped',
  );
  const at = rows.findLastIndex((row) => row.kind === 'failure' || row.kind === 'user');
  const endRow = rows[end];
  if (chat && endRow?.kind === 'failure' && end === at)
    rows[end] = { ...endRow, ended: chat.lastRunStatus === 'failed', recovering: chat.busy };
  if (chat?.retry || chat?.doctor) {
    const tail = rows[end];
    if (tail?.kind === 'stopped') rows[end] = { ...tail, latest: true };
    else {
      const last = rows[at];
      if (last?.kind === 'failure') rows[at] = { ...last, latest: true };
    }
  }
  const cut = chat?.lastRunStatus;
  if (chat?.retry && !chat.busy && (cut === 'interrupted' || cut === 'expired')) {
    const tail = rows[end];
    if (tail?.kind === 'stopped') rows[end] = { ...tail, cut };
    else if (tail?.kind === 'user' || tail?.kind === 'bot')
      rows.splice(end + 1, 0, {
        kind: 'stopped',
        key: `cut-${chat.retry.runId}`,
        latest: true,
        cut,
        ...(tail.kind === 'user' ? { alone: true } : {}),
      });
  }
  const setup = liveSetupMode(state, chatId, botId);
  if (setup) rows.push({ kind: 'card', key: 'setup', card: { kind: 'setup', mode: setup } });
  for (const notice of state.goalNotices ?? [])
    rows.push({
      kind: 'goal-notice',
      key: `goal-${notice.id}`,
      workItemId: notice.workItemId,
      text: notice.text,
      anchor: `entry-${notice.id}`,
    });
  if (state.stopNotice && !chat?.busy)
    rows.push({
      kind: 'stop-notice',
      key: state.stopNotice.id,
      text: state.stopNotice.text,
      anchor: `entry-${state.stopNotice.id}`,
    });
  for (const [index, text] of state.taskNotifications.entries())
    foldTaskResult(text, `task-${index}`, rows);
  return placeComputerFiles(rows, panelSnapshot(state).artifacts);
}

export type TranscriptSplit = { history: Row[]; tail: Row[] };
export function splitTail(rows: Row[]): TranscriptSplit {
  let at = rows.length;
  while (at > 0 && (rows[at - 1]!.kind === 'card' || rows[at - 1]!.kind === 'live')) at--;
  return { history: rows.slice(0, at), tail: rows.slice(at) };
}

function placeSources(
  rows: Row[],
  searches: Map<string, (SearchView | null)[]>,
  replyRun: Map<string, string>,
) {
  for (const [runId, views] of searches) {
    const sources = runSources(views);
    if (!sources.length) continue;
    let at = rows.findLastIndex((row) => row.kind === 'bot' && replyRun.get(row.key) === runId);
    if (at < 0) continue;
    if (rows[at + 1]?.kind === 'stopped') at += 1;
    rows.splice(at + 1, 0, { kind: 'sources', key: `sources-${runId}`, sources });
  }
}
