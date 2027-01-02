import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import {
  RealtimeVoiceRelay,
  Voice,
  type CreateRealtimeDriver,
  type PostCallSummaryInput,
  type RealtimeCallbacks,
  type RealtimeVoiceRuntime,
} from '../../server/voice/index.ts';
import { ACTION_NOT_STARTED } from '../../server/voice/realtime/action-authority.ts';
import { Costs } from '../../server/spend/index.ts';
import { ProviderKeys } from '../../server/vault/index.ts';

const ACCOUNT = 'owner';
const BRIEFING = 'Passport renewal is due today. Team lunch is on Friday.';

type SpokenRun = Parameters<CreateRealtimeDriver>[3];
type Submission = { chatId: string; content: string; requestId: string; finish: () => void };

const until = async (check: () => boolean) => {
  for (let tries = 0; !check() && tries < 200; tries += 1)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check());
};

async function startCall(
  t: TestContext,
  overrides: Partial<RealtimeVoiceRuntime> = {},
  summaryGraceMs = 20,
) {
  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, 'relay-reliability-secret-0123456789'),
    costs: new Costs(db),
  });
  voice.configure(ACCOUNT, { callEngine: 'call-cascade' });
  const submissions: Submission[] = [];
  const summaries: PostCallSummaryInput[] = [];
  const faults: string[] = [];
  const session: { callbacks?: RealtimeCallbacks; speak?: SpokenRun } = {};
  let chats = 0;

  const runtime: RealtimeVoiceRuntime = {
    voice,
    calls: {
      active: () => ({
        id: 'call-1',
        status: 'answered',
        botId: 'bot-1',
        chatId: 'desk',
        trigger: 'schedule',
        reason: BRIEFING,
      }),
      saveTranscript: () => 'call-1',
    },
    startVoiceCallChat: async () => `call-chat-${(chats += 1)}`,
    postCallSummary: async (input) => {
      summaries.push(input);
    },
    store: {
      chat: () => ({ id: 'desk', botId: 'bot-1', title: 'PA' }),
      bot: () => ({ id: 'bot-1', name: 'PA', instructions: 'Be brief.' }),
      log: (_chatId, kind, text) => faults.push(`${kind}: ${text}`),
    },
    transcript: async (chatId) => ({
      entries: submissions
        .filter((entry) => entry.chatId === chatId)
        .flatMap((entry) => [
          {
            kind: 'botroom.input',
            data: { runId: entry.requestId },
            model: [{ role: 'user', content: entry.content }],
          },
          {
            kind: 'pi.assistant',
            model: [{ role: 'assistant', stopReason: 'stop', content: `Answer in ${chatId}.` }],
          },
        ]),
    }),
    submit: async (chatId, content, requestId, _parent, options) => {
      let finish = () => {};
      const done = new Promise<void>((resolve) => (finish = resolve));
      submissions.push({ chatId, content, requestId, finish });
      options?.onAdmitted?.({ kind: 'run', runId: requestId });
      return { id: requestId, wait: () => done };
    },
    monitor: async () => ({ docs: {} }),
    ...overrides,
  };
  const relay = new RealtimeVoiceRelay(runtime, {
    summaryGraceMs,
    createDriver: (_resolved, _config, callbacks, speak) => {
      session.callbacks = callbacks;
      session.speak = speak;
      return { connect: async () => {}, sendAudio() {}, commit() {}, bargeIn() {}, close() {} };
    },
  });
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) =>
    relay.connect(req, socket, head, { account: ACCOUNT, context: 'ctx', chatId: 'desk' }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const client = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
  await new Promise<void>((resolve) => client.on('open', () => resolve()));
  await until(() => session.callbacks !== undefined);
  const lookup = (id: string, request: string) =>
    session.callbacks!.onToolCall({ id, name: 'botroom_act', request });
  const act = (request: string, callerTranscript?: string) =>
    session.callbacks!.onToolCall({
      id: `act-${request}`,
      name: 'botroom_act',
      request,
      executeNow: true,
      callerTranscript,
    });
  return {
    callbacks: session.callbacks!,
    speak: session.speak!,
    client,
    submissions,
    summaries,
    faults,
    lookup,
    act,
  };
}

test('a lookup fails cleanly and never reaches the desk chat when the call chat cannot start', async (t) => {
  let broken = true;
  const call = await startCall(t, {
    startVoiceCallChat: async () => {
      if (broken) throw new Error('database is locked');
      return 'call-chat-ok';
    },
  });
  call.callbacks.onUserTranscript('What is in my calendar?', true);
  await assert.rejects(call.lookup('l1', 'Read the calendar'), /could not start/);
  assert.equal(call.submissions.length, 0);
  assert.match(call.faults[0]!, /^fault: .*database is locked/);

  broken = false;
  const retry = call.lookup('l2', 'Read the calendar again');
  await until(() => call.submissions.length === 1);
  assert.equal(call.submissions[0]!.chatId, 'call-chat-ok');
  call.submissions[0]!.finish();
  assert.equal(await retry, 'Answer in call-chat-ok.');

  call.client.close();
  await until(() => call.summaries.length === 1);
  assert.deepEqual(call.summaries[0]!.unresolvedLookups, ['Read the calendar']);
});

test('overlapping lookups use separate call chats and a finished chat is reused', async (t) => {
  const call = await startCall(t);
  const email = call.lookup('email', 'Check email');
  const calendar = call.lookup('calendar', 'Check calendar');
  await until(() => call.submissions.length === 2);
  assert.deepEqual(call.submissions.map((entry) => entry.chatId).sort(), [
    'call-chat-1',
    'call-chat-2',
  ]);
  const [first, second] = call.submissions;
  second!.finish();
  first!.finish();
  assert.deepEqual([await email, await calendar].sort(), [
    'Answer in call-chat-1.',
    'Answer in call-chat-2.',
  ]);

  void call.lookup('files', 'Check files');
  await until(() => call.submissions.length === 3);
  assert.match(call.submissions[2]!.chatId, /^call-chat-[12]$/);
});

test('execute_now is refused unless the caller asked for the action during the call', async (t) => {
  const call = await startCall(t);
  call.callbacks.onUserTranscript("What's on my list now?", true);
  assert.equal(await call.act('Complete the list', "What's on my list now?"), ACTION_NOT_STARTED);
  call.callbacks.onUserTranscript("Don't send it now.", true);
  assert.equal(await call.act('Send the reply', "Don't send it now."), ACTION_NOT_STARTED);
  assert.equal(call.submissions.length, 0);

  call.callbacks.onUserTranscript('Send it right now.', true);
  const sent = call.act('Send the reply', 'Send it right now.');
  await until(() => call.submissions.length === 1);
  assert.match(call.submissions[0]!.requestId, /^voice_act_/);
  call.submissions[0]!.finish();
  assert.equal(await sent, 'Answer in call-chat-1.');
});

test('the wrap-up gets answers the caller never heard and leaves out the ones they did', async (t) => {
  const call = await startCall(t);
  call.callbacks.onUserTranscript('Check my email, calendar and files.', true);
  const heard = call.lookup('email', 'Check email');
  await until(() => call.submissions.length === 1);
  const missed = call.lookup('calendar', 'Check calendar');
  await until(() => call.submissions.length === 2);
  void call.lookup('files', 'Check files').catch(() => {});
  await until(() => call.submissions.length === 3);
  call.submissions[0]!.finish();
  call.submissions[1]!.finish();
  await Promise.all([heard, missed]);
  call.callbacks.onLookupsSpoken!(['email', 'files']);

  call.client.close();
  await until(() => call.summaries.length === 1);
  assert.deepEqual(call.summaries[0]!.unspokenLookups, [
    { request: 'Check calendar', answer: 'Answer in call-chat-2.' },
  ]);
  assert.deepEqual(call.summaries[0]!.unresolvedLookups, ['Check files']);
});

test('the first yes after a scheduled greeting reaches the bot with the briefing', async (t) => {
  const call = await startCall(t);
  call.callbacks.onAssistantTranscript('Have you got a few minutes for your briefing?', true);
  call.callbacks.onUserTranscript('Yes.', true);
  const turn = new AbortController();
  const reply = call.speak('Yes.', () => {}, turn.signal);
  await until(() => call.submissions.length === 1);
  const { content, requestId } = call.submissions[0]!;
  assert.match(content, /^Yes\./);
  assert.match(content, /Assistant: Have you got a few minutes for your briefing\?/);
  assert.doesNotMatch(content, /Caller: Yes\./);
  assert.match(content, /Passport renewal is due today/);
  assert.match(content, /most urgent item/);
  assert.match(requestId, /^voice_lookup_/);
  call.submissions[0]!.finish();
  await reply;

  call.callbacks.onAssistantTranscript('Shall I send the reply now?', true);
  call.callbacks.onUserTranscript('Yes please.', true);
  const second = new AbortController();
  t.after(() => second.abort());
  void call.speak('Yes please.', () => {}, second.signal).catch(() => {});
  await until(() => call.submissions.length === 2);
  assert.match(call.submissions[1]!.requestId, /^voice_act_/);
});

test('a spoken reply counts as heard only when it finished playing', async (t) => {
  const call = await startCall(t);
  const say = async (text: string, turn: AbortController) => {
    call.callbacks.onUserTranscript(text, true);
    const reply = call.speak(text, () => {}, turn.signal);
    const count = call.submissions.length;
    await until(() => call.submissions.length === count + 1);
    return reply;
  };
  const finishLast = async (count: number) => {
    await until(() => call.submissions.length === count);
    call.submissions[count - 1]!.finish();
  };
  const heard = new AbortController();
  const first = say('What is due today?', heard);
  await finishLast(1);
  await first;
  call.callbacks.onTurnSpoken!(heard.signal);

  const replaced = new AbortController();
  const second = say('What about Monday?', replaced);
  await until(() => call.submissions.length === 2);
  replaced.abort();
  assert.equal(await second, '');

  const cutOff = say('And on Friday?', new AbortController());
  await finishLast(3);
  await cutOff;

  call.client.close();
  await until(() => call.summaries.length === 1);
  assert.deepEqual(
    call.summaries[0]!.unspokenLookups?.map((lookup) => lookup.request),
    ['And on Friday?'],
  );
  assert.deepEqual(call.summaries[0]!.unresolvedLookups, []);
});

test('a failed transcript save and a failed wrap-up are logged and the summary is told', async (t) => {
  const summaries: PostCallSummaryInput[] = [];
  const call = await startCall(t, {
    calls: {
      active: () => null,
      saveTranscript: () => {
        throw new Error('disk is full');
      },
    },
    postCallSummary: async (input) => {
      summaries.push(input);
      throw new Error('model is offline');
    },
  });
  call.callbacks.onUserTranscript('Move the dentist to Monday.', true);
  call.callbacks.onAssistantTranscript('Noted.', true);
  assert.deepEqual(
    call.faults.filter((fault) => /disk is full/.test(fault)).length,
    1,
    'a repeated failure is logged once during the call',
  );
  call.client.close();
  await until(() => call.faults.some((fault) => /model is offline/.test(fault)));
  assert.equal(call.faults.filter((fault) => /disk is full/.test(fault)).length, 2);
  assert.equal(summaries[0]!.transcriptSaved, false);
});

test('an action still running at hangup reports its real result in the summary', async (t) => {
  const call = await startCall(t, {}, 2_000);
  call.callbacks.onUserTranscript('Send it right now.', true);
  const sent = call.act('Send the reply', 'Send it right now.');
  await until(() => call.submissions.length === 1);
  call.client.close();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(call.summaries.length, 0);
  call.submissions[0]!.finish();
  await sent;
  await until(() => call.summaries.length === 1);
  assert.deepEqual(call.summaries[0]!.liveActions, [
    JSON.stringify({ request: 'Send the reply', result: 'Answer in call-chat-1.' }),
  ]);
});

test('a second lookup is told what the first one already covers', async (t) => {
  const call = await startCall(t);
  void call.lookup('brief', 'Give the daily briefing').catch(() => {});
  await until(() => call.submissions.length === 1);
  void call.lookup('email', 'Check email').catch(() => {});
  await until(() => call.submissions.length === 2);
  assert.doesNotMatch(call.submissions[0]!.content, /Already being handled/);
  assert.match(
    call.submissions[1]!.content,
    /Already being handled by another lookup, so do not repeat it here:\n- "Give the daily briefing"/,
  );
});

test('a call the person starts opens with the notes from the briefing call they missed', async (t) => {
  const call = (createdAt: number, reason: string, trigger = 'schedule') => ({
    status: 'ended',
    botId: 'bot-1',
    chatId: 'desk',
    trigger,
    reason,
    createdAt,
  });
  const started = await startCall(t, {
    calls: {
      active: () => null,
      recentForBot: () => [
        call(Date.now() - 48 * 3_600_000, 'Old notes.'),
        call(Date.now() - 2 * 3_600_000, 'Parcel refund is overdue.'),
        call(Date.now() - 3_600_000, 'Done.', 'request_done'),
      ],
    },
  });
  void started.lookup('brief', 'What needs attention?').catch(() => {});
  await until(() => started.submissions.length === 1);
  assert.match(started.submissions[0]!.content, /Parcel refund is overdue/);
  assert.doesNotMatch(started.submissions[0]!.content, /Old notes/);
});
