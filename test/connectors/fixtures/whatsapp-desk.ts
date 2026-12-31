import { setTimeout as sleep } from 'node:timers/promises';
import { toolMark, WhatsAppService } from '../../../server/connectors/index.ts';
import type {
  WhatsAppInboundAction,
  WhatsAppInboundMessage,
  WhatsAppQuote,
  WhatsAppTransport,
  WhatsAppTransportHandlers,
} from '../../../server/connectors/whatsapp/types.ts';
import type { AttentionItem } from '../../../server/notifications/index.ts';
import { wireWhatsAppInbound } from '../../../server/runtime/wire/whatsapp-inbound.ts';
import type { WhatsAppInboundDeps } from '../../../server/runtime/wire/whatsapp-inbound.ts';
import { fitPayload, Store } from '../../../server/store/index.ts';

const OWNER = '+447700900123';
const OWNER_JID = '447700900123@s.whatsapp.net';

export type Outgoing = {
  id: string;
  kind: 'text' | 'media' | 'poll' | 'location' | 'contact';
  text: string;
  quote: WhatsAppQuote | null;
  mediaKind?: string;
  options?: string[];
};

export async function until(check: () => unknown, what = 'the expected state'): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(3);
  }
}

export function createPhone() {
  let handlers: WhatsAppTransportHandlers | null = null;
  let seq = 0;
  let online = true;
  let refuse: ((message: Omit<Outgoing, 'id'>) => boolean) | null = null;
  const sent: Outgoing[] = [];
  const edits: Array<{ id: string; text: string }> = [];
  const reactions: Array<{ id: string; emoji: string }> = [];
  const declined: string[] = [];
  const push = (message: Omit<Outgoing, 'id'>) => {
    if (!online) throw new Error('socket closed');
    if (refuse?.(message)) throw new Error('Timed Out');
    const id = `out-${++seq}`;
    sent.push({ id, ...message });
    return id;
  };
  const transport: WhatsAppTransport = {
    async connect(options) {
      handlers = options.handlers;
      await options.saveCreds();
      return {
        sendText: async (_jid, text, quote = null) => push({ kind: 'text', text, quote }),
        sendMedia: async (_jid, media, quote = null) =>
          push({ kind: 'media', text: media.caption ?? '', mediaKind: media.kind, quote }),
        sendPoll: async (_jid, poll) => ({
          id: push({ kind: 'poll', text: poll.question, options: poll.options, quote: null }),
          message: 'poll',
        }),
        sendLocation: async (_jid, place) =>
          push({ kind: 'location', text: place.name ?? '', quote: null }),
        sendContact: async (_jid, contact) =>
          push({ kind: 'contact', text: contact.name, quote: null }),
        editText: async (_jid, id, text) => {
          edits.push({ id, text });
        },
        sendReaction: async (_jid, id, emoji) => {
          reactions.push({ id, emoji });
        },
        declineCall: async (callId) => {
          declined.push(callId);
        },
        sendPresence: async () => {},
        markRead: async () => {},
        logout: async () => {},
        close: async () => {},
      };
    },
  };
  return {
    transport,
    sent,
    refuse: (when: typeof refuse) => {
      refuse = when;
    },
    edits,
    reactions,
    declined,
    texts: () => sent.map((message) => message.text),
    last: () => sent.at(-1)!,
    reactionsOn: (id: string) =>
      reactions.filter((reaction) => reaction.id === id).map((reaction) => reaction.emoji),
    open: () =>
      handlers!.onOpen({ botJid: '447700900456:1@s.whatsapp.net', botPhone: '+447700900456' }),
    drop() {
      online = false;
      handlers!.onClose({ kind: 'transient', statusCode: 428, reason: 'network' });
    },
    restore() {
      online = true;
      handlers!.onOpen({ botJid: '447700900456:1@s.whatsapp.net', botPhone: '+447700900456' });
    },
    say(id: string, text: string, extra: Partial<WhatsAppInboundMessage> = {}) {
      handlers!.onInboundMessage!({
        waMessageId: id,
        senderJid: OWNER_JID,
        senderPhone: OWNER,
        text,
        quotedMessageId: null,
        timestampMs: Date.now(),
        ...extra,
      });
    },
    act(action: Record<string, unknown> & { kind: string }, from = OWNER) {
      handlers!.onInboundAction!({
        senderJid: OWNER_JID,
        senderPhone: from,
        timestampMs: Date.now(),
        ...action,
      } as WhatsAppInboundAction);
    },
  };
}

type Turn = {
  chatId: string;
  content: string;
  requestId: string;
  runId: string;
  rootRunId: string;
  attachments: string[];
  end: (error?: Error) => void;
};

export async function createDesk(
  options: Partial<WhatsAppInboundDeps> & {
    phone?: ReturnType<typeof createPhone>;
    store?: Store;
    keepWelcome?: boolean;
    beforeSubmit?: () => void;
    pending?: AttentionItem[];
  } = {},
) {
  const {
    phone = createPhone(),
    store = new Store(':memory:'),
    keepWelcome,
    beforeSubmit,
    pending = [],
    ...overrides
  } = options;
  const fresh = !options.store;
  if (fresh) {
    store.db.exec(
      'CREATE TABLE run_follow_through (sourceRunId TEXT PRIMARY KEY, rootRunId TEXT NOT NULL, status TEXT NOT NULL)',
    );
  }
  const bots = [
    { id: 'bot-pa', name: 'PA' },
    { id: 'bot-scout', name: 'Scout' },
  ];
  const whatsapp = new WhatsAppService({
    db: store.db,
    secret: 'a-secret-only-for-this-test',
    transport: phone.transport,
    chunkDelayMs: 0,
    reconnectWaitMs: 20,
    ...(options.now ? { now: options.now } : {}),
  });
  const turns: Turn[] = [];
  const uploads: Array<{ name: string; mime: string }> = [];
  const decisions: Array<{ id: string; decision: string }> = [];
  const stopped: string[] = [];
  const voiced: string[] = [];
  const running = new Map<string, Turn>();
  const replies = new Map<string, Array<{ runId: string; text: string; stopReason: string }>>();
  const secrets = new Set<string>();
  const failures = new Map<string, string>();
  let seq = Number(
    (store.db.prepare('SELECT COUNT(*) AS count FROM runs').get() as { count: number }).count,
  );

  function begin(chatId: string, requestId: string, rootRunId?: string) {
    const runId = `run-${++seq}`;
    store.db
      .prepare('INSERT INTO runs VALUES (?,?,?,?,?,?,?)')
      .run(
        runId,
        chatId,
        requestId,
        rootRunId ?? runId,
        Date.now() + 60_000,
        'running',
        Date.now(),
      );
    return runId;
  }
  function write(chatId: string, runId: string, text: string, stopReason = 'stop') {
    replies.set(chatId, [...(replies.get(chatId) ?? []), { runId, text, stopReason }]);
  }
  function record(
    chatId: string,
    runId: string | null,
    text: string,
    entry: { kind?: string; origin?: string; author?: string; requestId?: string } = {},
  ) {
    const { kind = 'message', origin = 'message', author = 'bot', requestId } = entry;
    store.journalAppend(chatId, kind, fitPayload({ role: author, text, origin, requestId }), {
      runId,
      authorKind: author,
    });
  }
  function finish(turn: Turn, text: string, status = 'completed') {
    if (text) {
      write(turn.chatId, turn.runId, text);
      record(turn.chatId, turn.runId, text);
    }
    store.db.prepare('UPDATE runs SET status=? WHERE id=?').run(status, turn.runId);
    if (running.get(turn.chatId)?.runId === turn.runId) running.delete(turn.chatId);
    turn.end();
  }

  wireWhatsAppInbound({
    whatsapp,
    store: {
      bots: () => bots,
      chat: (id) => ({ id, botId: id.replace('desk-', ''), lineage: [id] }),
      latestRun: (chatId) => store.latestRun(chatId),
      slicesOf: (rootRunId) => store.slicesOf(rootRunId),
      run: (chatId) => store.latestRun(chatId),
      readLabels: (runId) => (secrets.has(runId) ? { confidentiality: 'secret' } : null),
      db: store.db,
      log: () => {},
    },
    privacy: { canSeeBot: () => true, ownsBot: () => true },
    desks: { ensure: async (botId) => ({ id: `desk-${botId}` }) },
    submit: async (chatId, content, requestId, _parent, submission) => {
      beforeSubmit?.();
      const busy = running.get(chatId);
      const runId = busy?.runId ?? begin(chatId, requestId);
      const rootRunId = busy?.rootRunId ?? runId;
      let settle = () => {};
      let fail = (_error: Error) => {};
      const ended = new Promise<void>((resolve, reject) => {
        settle = resolve;
        fail = reject;
      });
      const turn: Turn = {
        chatId,
        content,
        requestId,
        runId,
        rootRunId,
        attachments: submission.attachmentIds ?? [],
        end: (error) => (error ? fail(error) : settle()),
      };
      turns.push(turn);
      if (!busy) {
        running.set(chatId, turn);
        replies.set(chatId, [
          ...(replies.get(chatId) ?? []),
          { runId, text: '', stopReason: 'input' },
        ]);
      }
      record(chatId, runId, content, { author: 'person', requestId });
      submission.onAdmitted({
        kind: 'run',
        inputKind: busy ? 'botroom.steer' : 'botroom.input',
        originalRequestId: requestId,
        chatId,
        requestId,
        runId,
        rootRunId,
        deadline: 0,
        requester: 'owner',
      });
      return { id: `submission-${turns.length}`, wait: () => (busy ? Promise.resolve() : ended) };
    },
    transcript: async (chatId) => ({
      entries: (replies.get(chatId) ?? []).map(({ runId, text, stopReason }) =>
        stopReason === 'input'
          ? { kind: 'botroom.input', data: { runId } }
          : { model: [{ role: 'assistant', stopReason, content: text }] },
      ),
    }),
    voice: {
      transcribe: async (_account, { bytes }) => ({ text: Buffer.from(bytes).toString('utf8') }),
    },
    synthesizeVoiceNote: async ({ text }) => (
      voiced.push(text),
      {
        bytes: Buffer.from('OggS-voice'),
        fileName: 'voice.ogg',
        mime: 'audio/ogg; codecs=opus',
      }
    ),
    reader: {
      picture: async (bytes) => bytes,
      photo: async (bytes) => bytes,
      frames: async (bytes) => bytes,
      sound: async () => Buffer.from('words in the video'),
    },
    attachments: {
      upload: async ({ id, name, mime }) => {
        uploads.push({ name, mime });
        return { id };
      },
    },
    attention: { pending: () => pending },
    policy: {
      decide: () => ({ decision: 'allow' }),
      card: (id) =>
        pending.some((item) => item.target === `policy-${id}`)
          ? { id, fingerprint: 'print', status: 'pending' }
          : null,
      decideCard: ({ id, decision }) => {
        decisions.push({ id, decision });
        pending.splice(
          pending.findIndex((item) => item.target === `policy-${id}`),
          1,
        );
      },
    },
    interactions: {
      question: (id) => {
        const item = pending.find(({ target }) => target === `intent-${id}`);
        return item
          ? {
              id,
              chatId: item.chatId,
              status: 'pending',
              fingerprint: 'print',
              revision: 1,
              step: 0,
              questions: [],
            }
          : null;
      },
      updateQuestion: ({ id, action, answer }) => {
        decisions.push({ id, decision: answer ?? action });
        pending.splice(
          pending.findIndex(({ target }) => target === `intent-${id}`),
          1,
        );
      },
    },
    stopTree: (chatId) => {
      stopped.push(chatId);
      const turn = running.get(chatId);
      running.delete(chatId);
      if (!turn) return;
      store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run(turn.runId);
      turn.end(new Error('cancelled by stop'));
    },
    publicOrigin: () => 'https://botroom.example',
    burst: { quietMs: 15, mediaQuietMs: 15, maxMs: 200 },
    acknowledgementPollMs: 2,
    progressMs: 5,
    multiSlicePollMs: 2,
    unansweredAfterMs: 0,
    runFailure: (runId) => (failures.has(runId) ? { kind: failures.get(runId)! } : null),
    ...overrides,
  });

  if (fresh) {
    await whatsapp.startPairing('owner', { ownerPhone: OWNER });
    if (!keepWelcome)
      whatsapp.store.upsertConnection('owner', { welcomedAt: Date.now() }, Date.now());
  } else {
    whatsapp.init();
    await sleep(5);
  }
  phone.open();
  await whatsapp.runFollower('owner');
  return {
    phone,
    store,
    whatsapp,
    turns,
    uploads,
    pending,
    decisions,
    stopped,
    voiced,
    secrets,
    failures,
    begin,
    write,
    record,
    finish,
    end: (turn: Turn) => turn.end(),
    follow: () => whatsapp.runFollower('owner'),
    tool: (turn: Turn, message: string) =>
      whatsapp.sendToOwner('owner', {
        message,
        botId: turn.chatId.replace('desk-', ''),
        botName: 'PA',
        chatId: turn.chatId,
        runId: toolMark(turn.runId, message),
        includeLink: false,
      }),
    turn: async (count: number) => {
      await until(() => turns.length >= count, `${count} submitted turns`);
      return turns[count - 1]!;
    },
    close: () => whatsapp.close(),
  };
}

export const askCard = (
  id: string,
  body = 'Send the email',
  extra: Record<string, unknown> = {},
): AttentionItem =>
  ({
    id,
    chatId: 'desk-bot-pa',
    kind: 'approval',
    target: `policy-${id}`,
    body,
    at: Date.now(),
    ...extra,
  }) as unknown as AttentionItem;

export const askQuestion = (id: string, options: string[]): AttentionItem =>
  ({
    id,
    chatId: 'desk-bot-pa',
    kind: 'input',
    target: `intent-${id}`,
    body: 'Which day?',
    options,
    at: Date.now(),
  }) as unknown as AttentionItem;
