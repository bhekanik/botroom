import type {
  WhatsAppOwnerAction,
  WhatsAppOwnerInboundEvent,
  WhatsAppQuote,
  WhatsAppService,
  WhatsAppTurnRow,
} from '../../connectors/index.ts';
import type { Store } from '../../store/index.ts';
import { originalRequestId } from './whatsapp-follower.ts';
import { isOffline } from './whatsapp-send-errors.ts';
import { describeStored, readStored } from './whatsapp-stored.ts';

const QUICK_TRIES = 4;
const RETRY_STEP_MS = 3_000;
const SIGNAL_RETRY_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;

export function createWhatsAppCorrections(deps: {
  whatsapp: WhatsAppService;
  db: Store['db'];
  arrive: (event: WhatsAppOwnerInboundEvent, botId?: string | null) => Promise<void>;
  addressed: (account: string, text: string) => { botId: string; text: string } | null;
  reroute: (event: WhatsAppOwnerInboundEvent) => void;
  reread: (account: string, targetId: string, text: string) => boolean;
  isHandled: (account: string, waMessageId: string) => boolean;
  inTurn: (account: string, run: () => Promise<void>) => Promise<void>;
  stopTree?: (chatId: string) => Promise<unknown> | unknown;
  finish: (account: string, waMessageIds: readonly string[]) => void;
  react: (account: string, waMessageId: string, emoji: string) => void;
  quoteFor: (account: string, waMessageId: string) => WhatsAppQuote | null;
  say: (account: string, message: string, quote?: WhatsAppQuote | null) => Promise<unknown>;
  now: () => number;
}) {
  const { whatsapp, db, arrive, finish, react, say, now } = deps;
  const turns = whatsapp.store;
  const retries = new Map<string, { tried: number; triedAt: number; retryAt: number }>();
  const storedOf = (account: string, waMessageId: string) =>
    readStored(turns.turn(account, waMessageId)?.body);

  const isHeld = (account: string, turn: WhatsAppTurnRow) =>
    turn.status !== 'done' && !turn.rootRunId && !deps.isHandled(account, turn.waMessageId);

  async function edit(action: Extract<WhatsAppOwnerAction, { kind: 'edit' }>): Promise<void> {
    const { account, targetId, text, sentAt } = action;
    const stored = storedOf(account, targetId);
    if (!stored || stored.text === text) return;
    turns.rewriteTurn(account, targetId, JSON.stringify({ ...stored, text }));
    const turn = turns.turn(account, targetId);
    const named = deps.addressed(account, text);
    const event = {
      account,
      senderJid: stored.jid,
      senderPhone: whatsapp.ownerPhoneOf(account) ?? '',
      quotedMessageId: stored.quotedId ?? null,
      quotedText: stored.quoted,
      media: null,
      sentAt,
    };
    const reading = deps.reread(account, targetId, text);
    if (reading || (turn && isHeld(account, turn))) {
      if (named?.botId !== deps.addressed(account, stored.text)?.botId)
        deps.reroute({ ...event, waMessageId: targetId, text });
      retries.delete(`${account}:${targetId}`);
      return;
    }
    const waMessageId = `edit-${targetId}-${sentAt}`;
    if (named && turn?.botId && named.botId !== turn.botId) {
      await withdraw(
        account,
        targetId,
        'You changed who that message is for, so the first bot stopped working on it.',
      );
      await arrive({ ...event, waMessageId, text });
      return;
    }
    await arrive(
      {
        ...event,
        waMessageId,
        text: text.startsWith('/')
          ? text
          : `[I edited my earlier message. Use this version]\n${named?.text ?? text}`,
        quotedMessageId: whatsapp.findMessage(account, targetId)?.botId ? targetId : null,
        quotedText: stored.text,
      },
      turn?.botId,
    );
  }

  function startedWork(account: string, turn: WhatsAppTurnRow): boolean {
    const root = db.prepare('SELECT requestId FROM runs WHERE id=?').get(turn.rootRunId) as
      | { requestId: string }
      | undefined;
    const own = root && originalRequestId(root.requestId) === turn.requestId;
    return (
      Boolean(own) && turns.turnsOfRoot(account, turn.rootRunId!, turn.requestId ?? '').length === 1
    );
  }

  const remove = ({ account, targetId }: { account: string; targetId: string }): Promise<void> =>
    withdraw(account, targetId, 'You deleted that message, so I stopped working on it.');

  async function withdraw(account: string, targetId: string, notice: string): Promise<void> {
    const turn = turns.turn(account, targetId);
    if (!turn || turn.status === 'done') return;
    if (turn.status === 'received' || !turn.rootRunId || !turn.chatId) {
      finish(account, [targetId]);
      return;
    }
    if (deps.stopTree && startedWork(account, turn)) {
      finish(account, [targetId]);
      await deps.stopTree(turn.chatId);
      await say(account, notice);
      return;
    }
    const stored = readStored(turn.body);
    await arrive(
      {
        account,
        waMessageId: `edit-${targetId}-${now()}`,
        senderJid: stored?.jid ?? '',
        senderPhone: whatsapp.ownerPhoneOf(account) ?? '',
        text: '[I deleted this earlier message. Ignore it]',
        quotedMessageId: targetId,
        quotedText: stored ? describeStored(stored) : null,
        media: null,
        sentAt: now(),
      },
      turn.botId,
    );
  }

  async function recoverTurn(account: string, turn: WhatsAppTurnRow): Promise<void> {
    const run = turn.requestId
      ? (db
          .prepare('SELECT rootRunId FROM runs WHERE chatId=? AND requestId=?')
          .get(turn.chatId, turn.requestId) as { rootRunId: string } | undefined)
      : undefined;
    if (run) {
      turns.bindTurnRun(account, turn.requestId!, run.rootRunId);
      return;
    }
    const stored = readStored(turn.body);
    if (!stored || stored.media) {
      await say(
        account,
        'I couldn’t read this one. Please send it again.',
        deps.quoteFor(account, turn.waMessageId),
      ).catch((error: unknown) => {
        if (isOffline(error)) throw error;
      });
      finish(account, [turn.waMessageId]);
      react(account, turn.waMessageId, '❌');
      return;
    }
    await deps.inTurn(account, async () => {
      const latest = turns.turn(account, turn.waMessageId);
      if (!latest || latest.status === 'done') return;
      const { text } = readStored(latest.body) ?? stored;
      await arrive({
        account,
        waMessageId: turn.waMessageId,
        senderJid: stored.jid,
        senderPhone: whatsapp.ownerPhoneOf(account) ?? '',
        text,
        quotedMessageId: stored.quotedId ?? null,
        quotedText: stored.quoted,
        forwarded: stored.forwarded,
        media: null,
        sentAt: turn.sentAt,
        late: true,
      });
    });
  }

  const unanswered = (account: string): WhatsAppTurnRow[] =>
    turns
      .openTurns(account, 'received')
      .concat(turns.openTurns(account, 'working').filter((turn) => !turn.rootRunId));

  const held = (account: string): WhatsAppTurnRow[] =>
    unanswered(account).filter((turn) => isHeld(account, turn));

  async function recover(account: string): Promise<void> {
    const keyOf = (turn: WhatsAppTurnRow) => `${account}:${turn.waMessageId}`;
    const open = new Set(unanswered(account).map(keyOf));
    for (const key of retries.keys())
      if (key.startsWith(`${account}:`) && !open.has(key)) retries.delete(key);
    const connectedAt = turns.getConnection(account)?.lastConnectedAt ?? 0;
    const sentAt = turns.lastOutboundAt(account);
    let failure: unknown = null;
    for (const turn of held(account)) {
      const { tried, triedAt, retryAt } = retries.get(keyOf(turn)) ?? {
        tried: 0,
        triedAt: 0,
        retryAt: 0,
      };
      const worksAgain =
        connectedAt > triedAt || (sentAt > triedAt && now() - triedAt >= SIGNAL_RETRY_MS);
      if (retryAt > now() && !worksAgain) continue;
      const wait =
        tried < QUICK_TRIES
          ? 0
          : Math.min(RETRY_MAX_MS, RETRY_STEP_MS * 2 ** (tried - QUICK_TRIES));
      retries.set(keyOf(turn), { tried: tried + 1, triedAt: now(), retryAt: now() + wait });
      await recoverTurn(account, turn).catch((error: unknown) => {
        failure = error;
      });
    }
    if (failure) throw failure;
  }

  async function vote(
    action: Extract<WhatsAppOwnerAction, { kind: 'vote' }>,
    question: string | null,
  ): Promise<void> {
    const { account, targetId, options, sentAt } = action;
    await arrive({
      account,
      waMessageId: `vote-${targetId}-${sentAt}`,
      senderJid: '',
      senderPhone: whatsapp.ownerPhoneOf(account) ?? '',
      text: options[0]!,
      quotedMessageId: targetId,
      quotedText: question,
      media: null,
      sentAt,
    });
  }

  return { edit, remove, recover, vote, held };
}
