import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { CALL_SUMMARY_REQUEST_PREFIX, isCallSummaryRun } from '../../policy/index.ts';
import { selectTurnReply } from '../../conversation/index.ts';
import type { DeskMessages } from '../../conversation/index.ts';
import type { PiEntry } from '../../conversation/index.ts';
import type { RunRow, Store } from '../../store/index.ts';
import { buildPostCallWrapUpPrompt, type PostCallSummaryInput } from '../../voice/index.ts';

type VoiceCallRunsDeps<Model = unknown> = {
  store: Store;
  preferences: { chatModel: (chatId: string) => { effective: Model } };
  startTaskChat: (botId: string, account: string, title: string) => Promise<{ id: string }>;
  submit: (
    chatId: string,
    content: string,
    requestId: string,
    parentRun: null,
    options: {
      source: 'owner';
      words: 'person';
      account: string;
      model?: Model;
    },
  ) => Promise<unknown>;
  monitor: (chatId: string) => Promise<{ entries?: PiEntry[] | null }>;
  conversation: (chatId: string) => Promise<{
    submit: (request: object, context: typeof ctx) => Promise<unknown>;
  }>;
  deskMessage: () => DeskMessages;
  live: { touch: () => void };
};

export function createVoiceCallRuns<Model = unknown>(deps: VoiceCallRunsDeps<Model>) {
  const { store, preferences, startTaskChat, submit, monitor, conversation, deskMessage, live } =
    deps;

  async function appendVoiceTranscript(
    chatId: string,
    role: 'user' | 'assistant',
    text: string,
    engine: string,
  ): Promise<void> {
    const clean = text.trim();
    if (!clean) return;
    if (!store.chat(chatId)) return;
    const now = Date.now();
    const conv = await conversation(chatId);
    const model =
      role === 'user'
        ? [{ role: 'user' as const, content: clean, timestamp: now }]
        : [
            {
              role: 'assistant' as const,
              content: [{ type: 'text' as const, text: clean }],
              api: 'openai-responses' as const,
              provider: 'botroom-voice',
              model: engine,
              usage: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 0,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
              stopReason: 'stop' as const,
              timestamp: now,
            },
          ];
    await conv.submit(
      {
        type: 'write',
        entry: {
          kind: 'botroom.voice_turn',
          data: { role, engine, at: now },
          model,
        },
      },
      ctx,
    );
    await monitor(chatId);
  }

  async function startVoiceCallChat(
    deskChatId: string,
    account: string,
    title = 'Live voice call',
  ): Promise<string> {
    const desk = store.chat(deskChatId);
    const task = await startTaskChat(desk.botId, account, title);
    store.db
      .prepare('UPDATE chats SET parentId=?,rootId=?,lineage=? WHERE id=?')
      .run(desk.id, desk.rootId, JSON.stringify(desk.lineage), task.id);
    store.setThread(
      task.id,
      desk.botId,
      'task',
      store.thread(desk.id)?.audience ?? `account:${account}`,
    );
    return task.id;
  }

  async function postCallSummary(input: PostCallSummaryInput): Promise<void> {
    if (!input.turns.some((turn) => turn.role === 'user' && turn.text.trim().length > 0)) return;
    const desk = store.chat(input.deskChatId);
    const requestId = `${CALL_SUMMARY_REQUEST_PREFIX}${input.callId}`;
    try {
      const wrapUpChatId = await startVoiceCallChat(desk.id, input.account, 'Call summary');
      await submit(wrapUpChatId, buildPostCallWrapUpPrompt(input), requestId, null, {
        source: 'owner',
        words: 'person',
        account: input.account,
        model: preferences.chatModel(desk.id).effective,
      });
    } catch (error) {
      await deskMessage()(desk.id, {
        id: `call-summary-failed-${input.callId}`,
        text:
          input.transcriptSaved === false
            ? 'I could not start the summary for our call, and the transcript was not saved. No follow-ups from the call have been done. Please tell me again what you need.'
            : 'I could not start the summary for our call, so no follow-ups from it have been done. The transcript is saved. Ask me to go through it and I will pick them up.',
        origin: 'call',
        callId: input.callId,
      });
      live.touch();
      throw error;
    }
  }

  function entriesForRun(entries: readonly PiEntry[], run: RunRow): PiEntry[] {
    const idx = entries.findIndex(
      (entry) =>
        (entry.kind === 'botroom.input' || entry.kind === 'botroom.steer') &&
        entry.data?.runId === run.id,
    );
    const slice = idx >= 0 ? entries.slice(idx + 1) : [...entries];
    const nextInput = slice.findIndex(
      (entry) => entry.kind === 'botroom.input' && entry.data?.runId && entry.data.runId !== run.id,
    );
    return nextInput >= 0 ? slice.slice(0, nextInput) : slice;
  }

  async function deliverCallSummary(run: RunRow | null | undefined): Promise<void> {
    if (!run || !isCallSummaryRun(run, store.db)) return;
    if (store.thread(run.chatId)?.kind !== 'task') return;
    let deskChatId: string | null = null;
    try {
      deskChatId = store.chat(run.chatId).parentId ?? null;
    } catch {
      return;
    }
    if (!deskChatId) return;
    let text = '';
    if (run.status === 'completed') {
      const entries = (await monitor(run.chatId)).entries ?? [];
      const turnEntries = entriesForRun(entries, run);
      const selected = selectTurnReply(turnEntries, new Map());
      text =
        selected?.text?.trim() ||
        'The call ended without a summary. Check the transcript and verify pending actions before retrying.';
    } else if (run.id === run.rootRunId) {
      text =
        'I could not finish the post-call summary and follow-up automatically. Check the call transcript or ask me to retry.';
    }
    if (!text) return;
    const rawRequestId = run.requestId?.startsWith(CALL_SUMMARY_REQUEST_PREFIX)
      ? run.requestId
      : (
          store.db.prepare('SELECT requestId FROM runs WHERE id=?').get(run.rootRunId) as
            | { requestId?: string | null }
            | undefined
        )?.requestId;
    const callId = rawRequestId?.startsWith(CALL_SUMMARY_REQUEST_PREFIX)
      ? rawRequestId.slice(CALL_SUMMARY_REQUEST_PREFIX.length) || null
      : null;
    await deskMessage()(deskChatId, {
      id: `call-summary-${run.id}`,
      text,
      origin: 'call',
      runId: run.id,
      taskChatId: run.chatId,
      callId,
    });
    live.touch();
  }

  return { appendVoiceTranscript, startVoiceCallChat, postCallSummary, deliverCallSummary };
}
