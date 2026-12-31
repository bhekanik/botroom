import { acknowledgementMark } from '../../connectors/index.ts';
import type { WhatsAppQuote, WhatsAppService, WhatsAppTurnRow } from '../../connectors/index.ts';
import type { Store } from '../../store/index.ts';
import type { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';
import { hasPendingFollowThrough } from './whatsapp-replies.ts';
import type { createWhatsAppReplyDeliverer } from './whatsapp-replies.ts';
import { isOffline, whatsAppFailure } from './whatsapp-send-errors.ts';
import { isVoiceNoteRequest } from './whatsapp-voice-replies.ts';
import { NOTE_ID, readStored } from './whatsapp-stored.ts';

type JournalRow = {
  seq: number;
  kind: string;
  authorKind: string;
  runId: string | null;
  payloadJson: string;
  createdAt: number;
};
type Follow = { chatId: string; botId: string; active: number };
type RootRow = { id: string; requestId: string };

export type WhatsAppFollowerDeps = {
  whatsapp: WhatsAppService;
  store: { db: Store['db']; log: Store['log'] };
  approvals: WhatsAppApprovalBridge;
  deliverer: ReturnType<typeof createWhatsAppReplyDeliverer>;
  botName: (account: string, botId: string) => string | null;
  muted: (account: string, botId: string) => boolean;
  runFailure: (runId: string) => { kind: string } | null | undefined;
  stillWorking: (rootRunId: string, chatId: string) => boolean;
  inFlight: (rootRunId: string) => boolean;
  botUrl: (botId: string) => string | null;
  quoteFor: (account: string, waMessageId: string) => WhatsAppQuote | null;
  react: (account: string, waMessageId: string, emoji: string) => void;
  now: () => number;
  recover: (account: string) => Promise<void>;
  finish: (account: string, waMessageIds: readonly string[]) => void;
  unansweredAfterMs: number;
};

const BATCH = 50;
const MAX_AGE_MS = 24 * 60 * 60_000;
const MAX_SEND_ATTEMPTS = 10;
const BLOCKING_ATTEMPTS = 3;
const NOTICE_RETRY_MS = 60_000;
const ASK_GRACE_MS = 10_000;
const RETRY_STEP_MS = 3_000;
const RETRY_MAX_MS = 5 * 60_000;
const SPOKEN_ORIGINS = new Set(['goal', 'wake', 'schedule', 'teammate', 'question', 'computer']);

export function latestJournalSeq(db: Store['db'], chatId: string): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM journal_entries WHERE chatId=?')
    .get(chatId) as { seq: number };
  return Number(row.seq);
}

export const originalRequestId = (requestId: string): string =>
  requestId.replace(/(?:-result|-retry|-part\d+)+$/, '');

export function createWhatsAppFollower(deps: WhatsAppFollowerDeps) {
  const { whatsapp, store, approvals, deliverer, now } = deps;
  const { db } = store;
  const attempts = new Map<string, { tried: number; retryAt: number }>();
  const passed = new Set<string>();
  const held = new Set<string>();
  const settledSince = new Map<string, number>();

  const rootOf = (runId: string): RootRow | null =>
    (db
      .prepare(
        'SELECT root.id, root.requestId FROM runs run JOIN runs root ON root.id=run.rootRunId WHERE run.id=?',
      )
      .get(runId) as RootRow | undefined) ?? null;

  const turnsOf = (account: string, root: RootRow | null) =>
    root ? whatsapp.store.turnsOfRoot(account, root.id, originalRequestId(root.requestId)) : [];

  function earlierOnly(account: string, root: RootRow, runId: string): boolean {
    const runs = db
      .prepare('SELECT id FROM runs WHERE rootRunId=? ORDER BY created, rowid')
      .all(root.id) as Array<{ id: string }>;
    const at = runs.findIndex(({ id }) => id === runId);
    const sent = ({ id }: { id: string }) => whatsapp.hasOutboundForRun(account, id);
    return at > 0 && runs.slice(0, at).some(sent) && !runs.slice(at).some(sent);
  }

  function finishTurns(account: string, turns: readonly WhatsAppTurnRow[], emoji: string) {
    deps.finish(
      account,
      turns.map((turn) => turn.waMessageId),
    );
    const first = new Map(turns.toReversed().map((turn) => [turn.requestId, turn.waMessageId]));
    for (const waMessageId of first.values()) deps.react(account, waMessageId, emoji);
  }

  async function deliverEntry(
    account: string,
    follow: Follow,
    row: JournalRow,
  ): Promise<'next' | 'wait'> {
    const payload = JSON.parse(row.payloadJson) as {
      text?: unknown;
      origin?: unknown;
      truncated?: unknown;
    };
    const reply = typeof payload.text === 'string' ? payload.text.trim() : '';
    const isResult = row.kind === 'outcome' && SPOKEN_ORIGINS.has(String(payload.origin));
    const isReply = row.kind === 'message' && row.authorKind === 'bot';
    if (!reply || reply === 'SILENT_OK' || (!isResult && !isReply)) return 'next';
    const root = row.runId ? rootOf(row.runId) : null;
    if (root && deps.inFlight(root.id)) return 'wait';
    if (root && whatsapp.hasOutboundForRun(account, acknowledgementMark(root.id, reply)))
      return 'next';
    const turns = turnsOf(account, root);
    const answered = turns.some(
      (turn) =>
        turn.status === 'done' &&
        turn.rootRunId === root?.id &&
        row.createdAt <= turn.updatedAt &&
        !readStored(turn.body)?.withdrawn,
    );
    if (answered && !(isReply && root && earlierOnly(account, root, row.runId!))) return 'next';
    const mark = (isReply && row.runId) || `journal-${follow.chatId}-${row.seq}`;
    const sentByRun = whatsapp.hasOutboundForRun(account, mark);
    const wanted =
      turns.length > 0 ||
      (Boolean(follow.active) &&
        whatsapp.followUpsOf(account) &&
        !deps.muted(account, follow.botId));
    const open = turns.filter((turn) => turn.status !== 'done');
    if (sentByRun) {
      finishTurns(account, open, '✅');
      return 'next';
    }
    if (now() - row.createdAt > MAX_AGE_MS) {
      finishTurns(account, open, '❌');
      return 'next';
    }
    if (!wanted) return 'next';
    const name = deps.botName(account, follow.botId);
    if (!name) return 'next';
    const preference = whatsapp.voiceRepliesOf(account);
    await deliverer.deliverRecorded({
      account,
      chatId: follow.chatId,
      bot: { id: follow.botId, name },
      runId: mark,
      sourceRunId: row.runId,
      recordedAt: row.createdAt,
      rootRunId: root?.id ?? '',
      reply,
      truncated: payload.truncated === true,
      spoken:
        preference === 'always' || (preference === 'auto' && isVoiceNoteRequest(root?.requestId)),
      quote: quoteOf(account, turns),
    });
    finishTurns(account, open, '✅');
    return 'next';
  }

  function quoteOf(account: string, turns: readonly WhatsAppTurnRow[]): WhatsAppQuote | null {
    const quotes = turns
      .filter((turn) => !NOTE_ID.test(turn.waMessageId) && !readStored(turn.body)?.withdrawn)
      .map(({ waMessageId }) => deps.quoteFor(account, waMessageId));
    return quotes.findLast(Boolean) ?? null;
  }

  async function giveUp(account: string, follow: Follow, row: JournalRow): Promise<boolean> {
    const name = deps.botName(account, follow.botId);
    const chatUrl = deps.botUrl(follow.botId);
    const told =
      !name ||
      (await whatsapp
        .sendToOwner(account, {
          message: `${name} has an answer for you, but WhatsApp did not accept it. Read it in Botroom.`,
          chatUrl,
          botId: follow.botId,
          botName: name,
          chatId: follow.chatId,
          runId: 'wa-note',
          includeLink: Boolean(chatUrl),
          priority: 'reply',
        })
        .then(
          () => true,
          () => false,
        ));
    if (!told) return false;
    const turns = turnsOf(account, row.runId ? rootOf(row.runId) : null);
    finishTurns(
      account,
      turns.filter((turn) => turn.status !== 'done'),
      '❌',
    );
    return true;
  }

  const keyOf = (account: string, follow: Follow, row: JournalRow) =>
    `${account}:${follow.chatId}:${row.seq}:${row.createdAt}`;

  async function tryEntry(
    account: string,
    follow: Follow,
    row: JournalRow,
  ): Promise<'next' | 'later' | 'stop'> {
    const key = keyOf(account, follow, row);
    if (passed.has(key)) return 'next';
    const attempt = attempts.get(key);
    const tried = attempt?.tried ?? 0;
    if (attempt && now() < attempt.retryAt) return tried < BLOCKING_ATTEMPTS ? 'stop' : 'later';
    try {
      if ((await deliverEntry(account, follow, row)) === 'wait') return 'later';
    } catch (error) {
      if (isOffline(error)) return 'stop';
      store.log(
        follow.chatId,
        'whatsapp',
        `WhatsApp follow-up was not sent (try ${tried + 1}): ${error instanceof Error ? error.message : String(error)}`,
      );
      if (tried + 1 < MAX_SEND_ATTEMPTS || !(await giveUp(account, follow, row))) {
        const wait = Math.min(RETRY_MAX_MS, RETRY_STEP_MS * 2 ** tried);
        attempts.set(key, { tried: tried + 1, retryAt: now() + wait });
        return tried + 1 < BLOCKING_ATTEMPTS ? 'stop' : 'later';
      }
    }
    attempts.delete(key);
    passed.add(key);
    return 'next';
  }

  async function followChat(
    account: string,
    follow: ReturnType<WhatsAppService['store']['follows']>[number],
  ) {
    const rows = db
      .prepare(
        'SELECT seq, kind, authorKind, runId, payloadJson, createdAt FROM journal_entries WHERE chatId=? AND seq>? ORDER BY seq LIMIT ?',
      )
      .all(follow.chatId, follow.afterSeq, BATCH) as JournalRow[];
    const working = whatsapp.store
      .openTurns(account, 'working')
      .filter((turn) => turn.chatId === follow.chatId);
    let active = Boolean(follow.active);
    let behind = false;
    for (const row of rows) {
      if (row.kind === 'message' && row.authorKind === 'person') {
        const { requestId } = JSON.parse(row.payloadJson) as {
          requestId?: unknown;
        };
        active = typeof requestId === 'string' && requestId.startsWith('wa-');
      } else {
        const outcome = await tryEntry(account, { ...follow, active: active ? 1 : 0 }, row);
        if (outcome !== 'next') behind = true;
        if (outcome === 'stop') break;
      }
      if (behind) continue;
      whatsapp.store.advanceFollow(account, follow.chatId, row.seq, active);
      passed.delete(keyOf(account, follow, row));
    }
    if (behind) held.add(follow.chatId);
    else held.delete(follow.chatId);
    const answering = working.some((turn) => turn.rootRunId && deps.inFlight(turn.rootRunId));
    const wanted = active && whatsapp.followUpsOf(account) && !deps.muted(account, follow.botId);
    if (working.length || wanted || approvals.isRetrying(account, follow.chatId))
      await approvals.surfaceNewAsks(account, follow.chatId, new Set(), {
        since: follow.since,
        until: answering ? now() - ASK_GRACE_MS : Infinity,
      });
  }

  async function settleSilentTurns(account: string) {
    const byRequest = new Map<string, WhatsAppTurnRow[]>();
    for (const turn of whatsapp.store.openTurns(account, 'working')) {
      if (!turn.requestId || !turn.rootRunId || !turn.chatId || !turn.botId) continue;
      byRequest.set(turn.requestId, [...(byRequest.get(turn.requestId) ?? []), turn]);
    }
    for (const requestId of settledSince.keys())
      if (!byRequest.has(requestId)) settledSince.delete(requestId);
    for (const [requestId, turns] of byRequest) {
      const { rootRunId, chatId, botId } = turns[0]! as {
        rootRunId: string;
        chatId: string;
        botId: string;
      };
      const last = db
        .prepare(
          'SELECT id, rootRunId, status FROM runs WHERE chatId=? AND (rootRunId=? OR requestId=?) ORDER BY created DESC, rowid DESC LIMIT 1',
        )
        .get(chatId, rootRunId, `${requestId}-result`) as
        | { id: string; rootRunId: string; status: string }
        | undefined;
      const waiting =
        !last ||
        last.status === 'running' ||
        deps.inFlight(rootRunId) ||
        hasPendingFollowThrough(db, rootRunId) ||
        hasPendingFollowThrough(db, last.rootRunId) ||
        deps.stillWorking(rootRunId, chatId) ||
        held.has(chatId) ||
        (last.status === 'completed' &&
          approvals.listPending(account, chatId).some((ask) => ask.createdAt >= turns[0]!.sentAt));
      if (waiting) {
        settledSince.delete(requestId);
        continue;
      }
      const since = settledSince.get(requestId) ?? now();
      settledSince.set(requestId, since);
      if (now() - since < deps.unansweredAfterMs) continue;
      const name = deps.botName(account, botId);
      if (!name || ['cancelled', 'stopped'].includes(last.status)) {
        finishTurns(account, turns, '⏹️');
        continue;
      }
      const decided = whatsapp.store.askedSince(account, chatId, turns[0]!.sentAt);
      const covered = deliverer.covered(account, [rootRunId, last.id], '');
      if (last.status === 'completed' && (decided || covered)) {
        finishTurns(account, turns, '✅');
        continue;
      }
      const kind =
        deps.runFailure(last.id)?.kind ?? (last.status === 'interrupted' ? 'restart' : null);
      const chatUrl = last.status === 'completed' ? null : deps.botUrl(botId);
      const told = await whatsapp
        .sendToOwner(account, {
          message:
            last.status === 'completed'
              ? `${name} finished without writing an answer. Ask again, or say what is missing.`
              : whatsAppFailure(name, kind),
          chatUrl,
          botId,
          botName: name,
          chatId,
          runId: 'wa-note',
          quote: quoteOf(account, turns),
          includeLink: Boolean(chatUrl),
          priority: 'reply',
        })
        .then(
          () => true,
          (error: unknown) => {
            if (isOffline(error)) throw error;
            return now() - turns[0]!.sentAt > MAX_AGE_MS;
          },
        );
      if (!told) {
        settledSince.set(requestId, now() + NOTICE_RETRY_MS);
        continue;
      }
      finishTurns(account, turns, last.status === 'completed' ? '✅' : '❌');
    }
  }

  async function welcome(account: string) {
    const connection = whatsapp.store.getConnection(account);
    if (!connection || connection.welcomedAt !== null) return;
    await whatsapp.sendToOwner(account, {
      message: [
        '*You’re linked.* Message your bots here the way you would message a person.',
        '',
        '- Send text, voice notes, photos, videos, files, contacts or a location',
        '- Start with *@BotName* to pick a bot, or swipe-reply to one of its messages',
        '- React 👍 or 👎 when a bot asks for approval',
        '- Send */help* for everything else',
      ].join('\n'),
      includeLink: false,
      priority: 'reply',
    });
    whatsapp.store.upsertConnection(account, { welcomedAt: now() }, now());
  }

  return async function follow(account: string): Promise<void> {
    const step = (what: string, run: () => Promise<void>) =>
      run().catch((error: unknown) => {
        if (!isOffline(error))
          store.log(
            null,
            'whatsapp',
            `WhatsApp could not ${what}: ${error instanceof Error ? error.message : String(error)}`,
          );
      });
    await step('send the welcome', () => welcome(account));
    await step('pick up earlier messages', () => deps.recover(account));
    for (const row of whatsapp.store.follows(account))
      await step('bring a later result', () => followChat(account, row));
    await step('close decided requests', () => approvals.retireDecidedAsks(account));
    await step('settle finished requests', () => settleSilentTurns(account));
  };
}
