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
import { NOTE_ID, originalId, readStored, wordsOf } from './whatsapp-stored.ts';

const STOP = /^stop[.!]?$/i;
const QUICK_TRIES = 4;
const RETRY_STEP_MS = 3_000;
const SIGNAL_RETRY_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;

const messageOf = (turn: WhatsAppTurnRow) => originalId(turn.waMessageId);

export function createWhatsAppCorrections(deps: {
  whatsapp: WhatsAppService;
  db: Store['db'];
  arrive: (event: WhatsAppOwnerInboundEvent, botId?: string | null) => Promise<void>;
  addressed: (
    account: string,
    text: string,
  ) => { botId: string; name: string; text: string } | null;
  misspelled: (account: string, text: string) => string | null;
  isReading: (account: string, waMessageId: string) => boolean;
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

  const probes = new Map<string, { waMessageId: string; at: number }>();
  const quotable = (account: string, targetId: string, botId: string | null | undefined) =>
    botId && whatsapp.findMessage(account, targetId)?.botId === botId ? targetId : null;

  function currentVersion(account: string, targetId: string): WhatsAppTurnRow | undefined {
    const versions = turns.versionsOf(account, targetId);
    while (versions.length > 1) {
      const newest = versions.at(-1)!;
      if (!isHeld(account, newest) && !deps.isReading(account, newest.waMessageId)) break;
      finish(account, [newest.waMessageId]);
      versions.pop();
    }
    return versions.at(-1);
  }

  async function edit(action: Extract<WhatsAppOwnerAction, { kind: 'edit' }>): Promise<void> {
    const { account, targetId, text, sentAt } = action;
    const stored = storedOf(account, targetId);
    if (!stored || stored.text === text) return;
    const named = deps.addressed(account, text);
    const misspelled = named || stored.media ? null : deps.misspelled(account, text);
    if (misspelled) {
      await say(account, misspelled, deps.quoteFor(account, targetId));
      return;
    }
    const current = currentVersion(account, targetId);
    const rewrite = () => turns.rewriteTurn(account, targetId, JSON.stringify({ ...stored, text }));
    const event = {
      account,
      senderJid: stored.jid,
      senderPhone: whatsapp.ownerPhoneOf(account) ?? '',
      quotedMessageId: stored.quotedId ?? null,
      quotedText: stored.quoted,
      media: null,
      sentAt,
    };
    const waMessageId = `edit-${targetId}-${sentAt}`;
    const unstarted =
      current?.waMessageId === targetId &&
      (deps.isReading(account, targetId) || isHeld(account, current));
    if (unstarted && (text.startsWith('/') || STOP.test(text)) && !stored.media) {
      rewrite();
      finish(account, [targetId]);
      await arrive({ ...event, waMessageId, text: STOP.test(text) ? '/stop' : text });
      return;
    }
    if (
      current?.waMessageId === targetId &&
      (deps.reread(account, targetId, text) || isHeld(account, current))
    ) {
      rewrite();
      if (named?.botId !== deps.addressed(account, stored.text)?.botId)
        deps.reroute({ ...event, waMessageId: targetId, text });
      retries.delete(`${account}:${targetId}`);
      return;
    }
    if (named && current?.botId && named.botId !== current.botId) {
      const group = togetherWith(account, targetId, current.botId);
      if (group.some((part) => part.stored.media || part.stored.quotedFile)) {
        await say(
          account,
          `I can’t move a file or a voice note to *${named.name}* once a bot has it, so nothing changed. Send it again and name *@${named.name}*.`,
          deps.quoteFor(account, targetId),
        );
        return;
      }
      const seen = group.map((part) => wordsOf(part.stored)).join('\n\n');
      rewrite();
      const earlier = group.flatMap((part) => turns.versionsOf(account, part.id));
      for (const part of group) {
        const words = part.id === targetId ? text : part.stored.text;
        await arrive({
          ...event,
          waMessageId: `edit-${part.id}-${sentAt}`,
          text: deps.addressed(account, words)?.text ?? words,
          quotedMessageId: part.stored.quotedId ?? null,
          quotedText: part.stored.quoted,
          forwarded: part.stored.forwarded,
          forBot: named.botId,
        });
      }
      for (const { id } of group) turns.moveTurn(account, id, named.botId);
      await withdraw(account, targetId, earlier, seen, true);
      return;
    }
    rewrite();
    await arrive(
      {
        ...event,
        waMessageId,
        text: text.startsWith('/')
          ? text
          : `[I edited my earlier message. Use this version]\n${named?.text ?? text}`,
        quotedMessageId: quotable(account, targetId, current?.botId),
        quotedText: stored.text,
      },
      current?.botId,
    );
  }

  function togetherWith(account: string, targetId: string, botId: string) {
    const ids = turns
      .versionsOf(account, targetId)
      .filter((turn) => turn.requestId && turn.botId === botId)
      .flatMap((turn) => turns.turnsOfRequest(account, turn.requestId!))
      .map(messageOf);
    return [...new Set([...ids, targetId])]
      .map((id) => ({
        id,
        stored: storedOf(account, id)!,
        latest: turns.versionsOf(account, id).at(-1),
        sentAt: turns.turn(account, id)?.sentAt ?? 0,
      }))
      .filter(
        ({ id, stored, latest }) =>
          id === targetId || (stored && !stored.deleted && latest?.botId === botId),
      )
      .sort((a, b) => a.sentAt - b.sentAt);
  }

  const botOf = ({ chatId, botId }: WhatsAppTurnRow): string | null =>
    (db.prepare('SELECT botId FROM chats WHERE id=?').get(chatId) as { botId: string } | undefined)
      ?.botId ?? botId;

  function unsentNotes(account: string, about: readonly WhatsAppTurnRow[]): string[] {
    const ids = new Set(about.map(messageOf));
    return turns
      .openTurns(account, 'received')
      .filter((turn) => NOTE_ID.test(turn.waMessageId) && ids.has(messageOf(turn)))
      .map((turn) => turn.waMessageId);
  }

  function solelyFor(
    account: string,
    { rootRunId, requestId }: WhatsAppTurnRow,
    bot: string | null,
    versions: readonly WhatsAppTurnRow[],
  ): WhatsAppTurnRow[] | null {
    const root = db.prepare('SELECT requestId FROM runs WHERE id=?').get(rootRunId) as
      | { requestId: string }
      | undefined;
    const started = root && originalRequestId(root.requestId);
    const ids = new Set(versions.map((turn) => turn.waMessageId));
    const sharing = turns.turnsOfRoot(account, rootRunId!, requestId ?? '');
    const movedAway = (turn: WhatsAppTurnRow) =>
      turns.versionsOf(account, messageOf(turn)).at(-1)?.botId !== bot;
    const withdrawn = (turn: WhatsAppTurnRow) =>
      ids.has(turn.waMessageId) ||
      NOTE_ID.test(turn.waMessageId) ||
      movedAway(turn) ||
      Boolean(readStored(turn.body)?.deleted);
    return sharing.some((turn) => turn.requestId === started) && sharing.every(withdrawn)
      ? sharing
      : null;
  }

  async function remove({
    account,
    targetId,
  }: {
    account: string;
    targetId: string;
  }): Promise<void> {
    const versions = turns.versionsOf(account, targetId);
    const target = readStored(versions[0]?.body);
    for (const { waMessageId, body } of versions) {
      const stored = readStored(body);
      if (stored)
        turns.rewriteTurn(account, waMessageId, JSON.stringify({ ...stored, deleted: true }));
    }
    await withdraw(account, targetId, versions, target && wordsOf(target), false);
  }

  async function withdraw(
    account: string,
    targetId: string,
    versions: readonly WhatsAppTurnRow[],
    seen: string | null,
    moved: boolean,
  ): Promise<void> {
    const open = versions.filter((turn) => !turns.isFinished(account, turn.waMessageId));
    const started = open.filter((turn) => turn.rootRunId && turn.chatId);
    const idle = open.filter((turn) => !started.includes(turn));
    finish(
      account,
      idle.map((turn) => turn.waMessageId),
    );
    const turn = started.at(-1);
    if (!turn) return;
    const bot = botOf(turn);
    const sharing = deps.stopTree && solelyFor(account, turn, bot, versions);
    if (sharing) {
      finish(
        account,
        sharing.map((version) => version.waMessageId),
      );
      finish(account, unsentNotes(account, sharing));
      await deps.stopTree!(turn.chatId!);
      await say(
        account,
        moved
          ? 'You changed who that message is for, so the first bot stopped working on it.'
          : 'You deleted that message, so I stopped working on it.',
      );
      return;
    }
    for (const { waMessageId } of started) {
      const body = JSON.stringify({ ...storedOf(account, waMessageId), withdrawn: true });
      turns.rewriteTurn(account, waMessageId, body);
      finish(account, [waMessageId]);
    }
    const stored = readStored(versions[0]?.body);
    await arrive({
      account,
      waMessageId: `deleted-${targetId}-${now()}`,
      senderJid: stored?.jid ?? '',
      senderPhone: whatsapp.ownerPhoneOf(account) ?? '',
      text: '[I deleted this earlier message. Ignore it]',
      quotedMessageId: null,
      quotedText: seen,
      media: null,
      sentAt: now(),
      forBot: bot ?? undefined,
    });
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
        forBot: stored.forBot,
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
    const waiting = held(account);
    const probe = probes.get(account);
    let mayProbe =
      !probe ||
      now() - probe.at >= SIGNAL_RETRY_MS ||
      !waiting.some((turn) => turn.waMessageId === probe.waMessageId);
    let failure: unknown = null;
    for (const turn of waiting) {
      const { tried, triedAt, retryAt } = retries.get(keyOf(turn)) ?? {
        tried: 0,
        triedAt: 0,
        retryAt: 0,
      };
      if (retryAt > now() && connectedAt <= triedAt) {
        if (sentAt <= triedAt || !mayProbe) continue;
        mayProbe = false;
        probes.set(account, { waMessageId: turn.waMessageId, at: now() });
      }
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
