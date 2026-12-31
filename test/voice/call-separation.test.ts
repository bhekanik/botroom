import { createCallerTranscriptTracker } from '../../server/voice/realtime/caller-transcript.ts';
import { waitForLiveAction } from '../../server/voice/realtime/relay-turn.ts';
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  assertVoiceLookupAllowed,
  CALL_SUMMARY_REQUEST_PREFIX,
  isCallSummaryRun,
  isVoiceActionRun,
  isVoiceLookupRun,
  VOICE_ACT_REQUEST_PREFIX,
  VOICE_LOOKUP_REQUEST_PREFIX,
  voiceLookupToolRefusal,
} from '../../server/policy/index.ts';
import {
  isVoiceCallRun,
  withVoiceCallSection,
} from '../../server/conversation/prompt/voice-call-context.ts';
import {
  buildPostCallWrapUpPrompt,
  createGeminiLiveDriver,
  createOpenAiCompatibleRealtimeDriver,
  formatCallTranscript,
  RealtimeVoiceRelay,
  Voice,
  type PostCallSummaryInput,
  type RealtimeCallbacks,
} from '../../server/voice/index.ts';
import { createVoiceCallRuns } from '../../server/runtime/wire/voice-call-runs.ts';
import { Costs } from '../../server/spend/index.ts';
import { ProviderKeys } from '../../server/vault/index.ts';

const SECRET = 'call-separation-test-secret-0123456789';
const ACCOUNT = 'owner';

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for condition.');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('voiceLookupToolRefusal allows read-only tools and blocks all writes, memory mutations, delegations, and interactive prompts', () => {
  const allowed: Array<[string, Record<string, unknown>]> = [
    ['mail_accounts', {}],
    ['mail_search', { query: { text: 'renewal' } }],
    ['mail_read', { accountId: 'a', messageRef: 'm' }],
    ['calendar_read', { from: '2026-12-30', to: '2026-12-31' }],
    ['ms_todo', { action: 'tasks' }],
    ['knowledge_search', { query: 'onboarding' }],
    ['journal_search', { query: 'morning brief' }],
    ['people_lookup', { query: 'Jordan' }],
    ['work_catalog', {}],
    ['list_bots', {}],
    ['web_search', { query: 'test' }],
    ['web_read', { url: 'https://example.com' }],
    ['home_assistant', { action: 'states' }],
    ['manage_schedule', { action: 'list' }],
    ['code_mode', { action: 'run', code: 'return 1;' }],
    ['workspace_file', { action: 'read', workspaceId: 'w', path: 'notes.md' }],
  ];
  for (const [name, args] of allowed) {
    assert.equal(voiceLookupToolRefusal(name, args), null, `expected ${name} to be allowed`);
  }

  const blocked: Array<[string, Record<string, unknown>]> = [
    ['remember', { note: { title: 'x', body: 'y' } }],
    ['remember_about_you', { text: 'x', category: 'fact', quote: 'x' }],
    ['people_remember', { name: 'Jordan' }],
    ['message_bot', { bot: 'OpsBot', message: 'hi' }],
    ['cloud_acquire', { requestKey: 'k' }],
    ['gmail_send', { to: 'a@example.com' }],
    ['calendar_hold', { title: 'x' }],
    ['home_assistant', { action: 'call', domain: 'light' }],
    ['manage_schedule', { action: 'pause' }],
    ['propose_schedule', { prompt: 'x' }],
    ['work_open', { title: 'x' }],
    ['work_close', { id: 'x' }],
    ['computer_run', { command: 'ls' }],
    ['code_mode', { action: 'save', name: 'x', code: 'return 1;' }],
    ['ask_user', { questions: [] }],
    ['resolve_user_request', { id: 'x' }],
    ['propose_setting', { setting: 'x' }],
  ];
  for (const [name, args] of blocked) {
    const refusal = voiceLookupToolRefusal(name, args);
    assert.ok(refusal, `expected ${name} to be blocked`);
    assert.match(refusal, /read-only live call lookup/i);
  }

  const lookupRun = {
    id: 'run-1',
    rootRunId: 'run-1',
    requestId: `${VOICE_LOOKUP_REQUEST_PREFIX}abc`,
  };
  const actionRun = {
    id: 'run-2',
    rootRunId: 'run-2',
    requestId: `${VOICE_ACT_REQUEST_PREFIX}abc`,
  };
  const summaryRun = {
    id: 'run-3',
    rootRunId: 'run-3',
    requestId: `${CALL_SUMMARY_REQUEST_PREFIX}call-1`,
  };
  assert.equal(isVoiceLookupRun(lookupRun), true);
  assert.equal(isVoiceActionRun(actionRun), true);
  assert.equal(isCallSummaryRun(summaryRun), true);
  assert.equal(isVoiceCallRun(lookupRun), true);
  assert.equal(isVoiceCallRun(actionRun), true);
  assert.equal(isVoiceCallRun(summaryRun), false);

  assert.throws(
    () => assertVoiceLookupAllowed(lookupRun, null, 'remember', { note: {} }),
    /read-only live call lookup/i,
  );
  assert.doesNotThrow(() => assertVoiceLookupAllowed(actionRun, null, 'remember', { note: {} }));

  const baseMessages = [{ role: 'system' as const, content: '', timestamp: 0, sections: {} }];
  const lookupPrompt = String(
    withVoiceCallSection(baseMessages, true, lookupRun)[0]?.sections?.voice_call ?? '',
  );
  const actPrompt = String(
    withVoiceCallSection(baseMessages, true, actionRun)[0]?.sections?.voice_call ?? '',
  );
  assert.match(lookupPrompt, /silent read-only background lookup/i);
  assert.match(actPrompt, /Verify immediate authorisation from their own words/i);
});

test('OpenAI Realtime runs default botroom_act lookups in the background and injects results at idle, while execute_now runs synchronously', async (t) => {
  const received: Array<Record<string, unknown>> = [];
  let upstreamSocket: WebSocket | null = null;
  const wss = new WebSocketServer({ noServer: true });
  const httpServer = http.createServer();
  httpServer.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      upstreamSocket = ws;
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        received.push(parsed);
        if (parsed.type === 'session.update') {
          ws.send(JSON.stringify({ type: 'session.updated' }));
        }
      });
    });
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    wss.close();
    httpServer.close();
  });
  const port = (httpServer.address() as { port: number }).port;

  let resolveLookup: ((value: string) => void) | null = null;
  let resolveAction: ((value: string) => void) | null = null;
  const toolCalls: Array<{ request: string; executeNow?: boolean }> = [];
  const toolStatuses: Array<string | null> = [];
  let audioChunks = 0;

  const driver = createOpenAiCompatibleRealtimeDriver(
    'openai-live',
    {
      engine: 'openai-live',
      model: 'gpt-realtime-2.1',
      voice: 'marin',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Base prompt',
      language: 'en',
      apiKey: 'sk-test-key',
      providerConfig: {},
    },
    {
      onReady() {},
      onPhase() {},
      onAudioOut() {
        audioChunks += 1;
      },
      onAudioClear() {},
      onAudioDone() {},
      onUserTranscript() {},
      onAssistantTranscript() {},
      onToolStatus(label) {
        toolStatuses.push(label);
      },
      onToolCall(call) {
        toolCalls.push({ request: call.request, executeNow: call.executeNow });
        return new Promise<string>((resolve) => {
          if (call.executeNow) resolveAction = resolve;
          else resolveLookup = resolve;
        });
      },
      onError() {},
    },
    (_url, headers) => new WebSocket(`ws://127.0.0.1:${port}`, { headers }),
  );
  t.after(() => driver.close());

  await driver.connect();

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'call_bg_1',
      name: 'botroom_act',
      arguments: JSON.stringify({
        request: 'Check renewal email for templates',
        status_label: 'Checking renewal email',
      }),
    }),
  );

  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'call_bg_1',
    ),
  );
  assert.equal(toolCalls.length, 1);
  assert.equal(toolCalls[0]?.executeNow, false);
  const ackMsg = received.find(
    (msg) =>
      msg.type === 'conversation.item.create' &&
      (msg.item as { call_id?: string })?.call_id === 'call_bg_1',
  );
  const ackPayload = JSON.parse(String((ackMsg?.item as { output?: string })?.output ?? '{}'));
  assert.equal(ackPayload.status, 'running_in_background');

  upstreamSocket!.send(JSON.stringify({ type: 'response.created' }));
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio.delta',
      delta: Buffer.from([1, 2, 3, 4]).toString('base64'),
    }),
  );
  await until(() => audioChunks >= 1);

  resolveLookup!('The renewal email has download buttons for both documents.');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { type?: string })?.type === 'message',
    ),
    false,
    'must hold background lookup result while assistant is speaking',
  );

  upstreamSocket!.send(JSON.stringify({ type: 'response.output_audio.done' }));
  upstreamSocket!.send(
    JSON.stringify({ type: 'response.done', response: { status: 'completed' } }),
  );
  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { type?: string })?.type === 'message',
    ),
  );
  const bgInjected = received.find(
    (msg) =>
      msg.type === 'conversation.item.create' &&
      (msg.item as { type?: string })?.type === 'message',
  );
  const bgText = String(
    (bgInjected?.item as { content?: Array<{ text?: string }> })?.content?.[0]?.text ?? '',
  );
  assert.match(bgText, /Background lookup finished \(Checking renewal email\)/);
  assert.match(bgText, /download buttons for both documents/);
  assert.equal(toolStatuses.at(-1), null);

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'call_now_1',
      name: 'botroom_act',
      arguments: JSON.stringify({
        request: 'Turn off the living room lights right now',
        status_label: 'Turning off lights',
        execute_now: true,
      }),
    }),
  );
  await until(() => resolveAction !== null);
  assert.equal(toolCalls[1]?.executeNow, true);
  assert.equal(
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'call_now_1',
    ),
    false,
    'execute_now must wait for action result before returning tool output',
  );
  resolveAction!('Living room lights are now off.');
  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'call_now_1',
    ),
  );
  const actMsg = received.find(
    (msg) =>
      msg.type === 'conversation.item.create' &&
      (msg.item as { call_id?: string })?.call_id === 'call_now_1',
  );
  assert.equal((actMsg?.item as { output?: string })?.output, 'Living room lights are now off.');
});

test('Gemini Live runs default botroom_act lookups non-blocking and sends clientContent when finished', async (t) => {
  const received: Array<Record<string, unknown>> = [];
  let upstreamSocket: WebSocket | null = null;
  const wss = new WebSocketServer({ noServer: true });
  const httpServer = http.createServer();
  httpServer.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      upstreamSocket = ws;
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        received.push(parsed);
        if ('setup' in parsed) {
          ws.send(JSON.stringify({ setupComplete: {} }));
        }
      });
    });
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    wss.close();
    httpServer.close();
  });
  const port = (httpServer.address() as { port: number }).port;

  let resolveLookup: ((value: string) => void) | null = null;
  const driver = createGeminiLiveDriver(
    {
      engine: 'gemini-live',
      model: 'gemini-2.5-flash-native-audio-preview-12-2025',
      voice: 'Puck',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Base prompt',
      language: 'en',
      apiKey: 'AIzaTestKey1234567890',
      providerConfig: {},
    },
    {
      onReady() {},
      onPhase() {},
      onAudioOut() {},
      onAudioClear() {},
      onAudioDone() {},
      onUserTranscript() {},
      onAssistantTranscript() {},
      onToolStatus() {},
      onToolCall(call) {
        assert.equal(call.executeNow, false);
        return new Promise<string>((resolve) => {
          resolveLookup = resolve;
        });
      },
      onError() {},
    },
    () => new WebSocket(`ws://127.0.0.1:${port}`),
  );
  t.after(() => driver.close());

  await driver.connect();
  upstreamSocket!.send(
    JSON.stringify({
      toolCall: {
        functionCalls: [
          {
            id: 'gem_1',
            name: 'botroom_act',
            args: { request: 'Check flight time', status_label: 'Checking flight' },
          },
        ],
      },
    }),
  );

  await until(() =>
    received.some((msg) => Boolean((msg as { toolResponse?: unknown }).toolResponse)),
  );
  const ack = received.find((msg) => Boolean((msg as { toolResponse?: unknown }).toolResponse)) as {
    toolResponse: { functionResponses: Array<{ response: { output: string } }> };
  };
  assert.equal(
    JSON.parse(ack.toolResponse.functionResponses[0]!.response.output).status,
    'running_in_background',
  );

  resolveLookup!('Your flight leaves at 15:40 from Heathrow.');
  await until(() =>
    received.some((msg) => Boolean((msg as { clientContent?: unknown }).clientContent)),
  );
  const injected = received.find((msg) =>
    Boolean((msg as { clientContent?: unknown }).clientContent),
  ) as {
    clientContent: { turns: Array<{ parts: Array<{ text: string }> }>; turnComplete: boolean };
  };
  assert.equal(injected.clientContent.turnComplete, true);
  assert.match(injected.clientContent.turns[0]!.parts[0]!.text, /15:40 from Heathrow/);
});

test('RealtimeVoiceRelay isolates live lookups from desk chat and triggers post-call summary on hangup', async (t) => {
  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
  });

  const submissions: Array<{ chatId: string; requestId: string; content: string }> = [];
  const savedTranscripts: Array<{ turns: number; inProgress: boolean }> = [];
  const postCallInputs: PostCallSummaryInput[] = [];
  let driverCallbacks: RealtimeCallbacks | null = null;

  const relay = new RealtimeVoiceRelay(
    {
      voice,
      store: {
        chat: (chatId) => ({ id: chatId, botId: 'bot-pa', title: 'PA' }),
        bot: () => ({ id: 'bot-pa', name: 'PA', instructions: 'Be a sharp PA.' }),
      },
      calls: {
        active: () => ({
          id: 'call-99',
          status: 'answered',
          botId: 'bot-pa',
          chatId: 'desk-1',
          trigger: 'schedule',
          reason: 'Noon brief: onboarding paperwork and domain renewal.',
        }),
        saveTranscript: (input) => {
          savedTranscripts.push({
            turns: input.turns.length,
            inProgress: input.inProgress === true,
          });
          return input.callId ?? 'generated-call-id';
        },
      },
      startVoiceCallChat: async () => 'hidden-call-chat-1',
      postCallSummary: async (input) => {
        postCallInputs.push(input);
      },
      transcript: async (chatId) => ({
        entries:
          chatId === 'hidden-call-chat-1'
            ? [
                {
                  id: 1,
                  kind: 'botroom.input',
                  data: { runId: submissions.at(-1)?.requestId },
                  model: [{ role: 'user', content: submissions.at(-1)?.content ?? '' }],
                },
                {
                  id: 2,
                  kind: 'pi.assistant',
                  model: [
                    { role: 'assistant', content: 'Both download buttons are in the email.' },
                  ],
                },
              ]
            : [],
      }),
      submit: async (chatId, content, requestId) => {
        submissions.push({ chatId, requestId, content });
        return { id: requestId, wait: async () => {} };
      },
      monitor: async () => ({}),
    },
    {
      createDriver: (_resolved, _config, callbacks) => {
        driverCallbacks = callbacks;
        return {
          async connect() {
            callbacks.onReady({
              engine: 'openai-live',
              model: 'gpt-realtime-2.1',
              voice: 'marin',
              inputSampleRate: 16_000,
              outputSampleRate: 24_000,
            });
          },
          sendAudio() {},
          commit() {},
          bargeIn() {},
          close() {},
        };
      },
    },
  );

  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, {
      account: ACCOUNT,
      context: 'ctx-1',
      chatId: 'desk-1',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = (server.address() as { port: number }).port;

  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>((resolve) => client.on('open', () => resolve()));
  await until(() => driverCallbacks !== null);

  driverCallbacks!.onAssistantTranscript('Hi Alex, got a few minutes for your briefing?', true);
  driverCallbacks!.onUserTranscript('Yes, did the provider send a template?', true);

  const lookupReply = await driverCallbacks!.onToolCall({
    id: 'tc-1',
    name: 'botroom_act',
    request: 'Check provider email for template',
    executeNow: false,
  });
  assert.equal(lookupReply, 'Both download buttons are in the email.');
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0]?.chatId, 'hidden-call-chat-1');
  assert.match(submissions[0]?.requestId ?? '', /^voice_lookup_/);
  assert.match(submissions[0]?.content ?? '', /<recent_call_dialogue>/);
  assert.match(submissions[0]?.content ?? '', /<call_briefing_context>/);

  assert.match(
    await driverCallbacks!.onToolCall({
      id: 'unclear',
      name: 'botroom_act',
      request: 'Dismiss the reminder',
      executeNow: true,
      callerTranscript: '',
    }),
    /confirm/,
  );
  assert.equal(submissions.length, 1);
  driverCallbacks!.onUserTranscript('Cancel domain renewal right now.', true);
  await driverCallbacks!.onToolCall({
    id: 'tc-2',
    name: 'botroom_act',
    request: 'Cancel domain renewal now',
    executeNow: true,
  });
  assert.equal(submissions.length, 2);
  assert.equal(submissions[1]?.chatId, 'hidden-call-chat-1');
  assert.match(submissions[1]?.requestId ?? '', /^voice_act_/);

  client.close();
  await until(() => postCallInputs.length === 1);

  assert.deepEqual(savedTranscripts, [
    { turns: 1, inProgress: true },
    { turns: 2, inProgress: true },
    { turns: 3, inProgress: true },
    { turns: 3, inProgress: false },
  ]);
  assert.deepEqual(postCallInputs[0]?.unspokenLookups, [
    {
      request: 'Check provider email for template',
      answer: 'Both download buttons are in the email.',
    },
  ]);
  assert.deepEqual(postCallInputs[0]?.unresolvedLookups, []);
  assert.equal(postCallInputs[0]?.deskChatId, 'desk-1');
  assert.equal(postCallInputs[0]?.callId, 'call-99');
  assert.equal(postCallInputs[0]?.liveActions?.length, 1);
  assert.equal(postCallInputs[0]?.turns.length, 3);
  assert.equal(
    submissions.some((entry) => entry.chatId === 'desk-1'),
    false,
    'live call must never submit chat turns directly into desk chat',
  );
});

test('createVoiceCallRuns creates linked hidden task chats, builds wrap-up prompt, and delivers summary cleanly to desk chat', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE chats (id TEXT PRIMARY KEY, botId TEXT, title TEXT, parentId TEXT, rootId TEXT, lineage TEXT);
    CREATE TABLE threads (chatId TEXT PRIMARY KEY, botId TEXT, kind TEXT, audience TEXT);
    CREATE TABLE runs (id TEXT PRIMARY KEY, chatId TEXT, rootRunId TEXT, requestId TEXT, status TEXT);
  `);
  db.prepare('INSERT INTO chats VALUES (?,?,?,?,?,?)').run(
    'desk-1',
    'bot-pa',
    'PA',
    null,
    'desk-1',
    '["bot-pa"]',
  );
  db.prepare('INSERT INTO threads VALUES (?,?,?,?)').run(
    'desk-1',
    'bot-pa',
    'desk',
    'account:owner',
  );

  const submitted: Array<{ chatId: string; requestId: string; content: string; source: string }> =
    [];
  const delivered: Array<{
    chatId: string;
    text: string;
    origin: string;
    taskChatId?: string | null;
  }> = [];
  let seq = 0;

  const store = {
    db,
    chat: (id: string) => {
      const row = db.prepare('SELECT * FROM chats WHERE id=?').get(id) as
        | {
            id: string;
            botId: string;
            title: string;
            parentId: string | null;
            rootId: string;
            lineage: string;
          }
        | undefined;
      if (!row) throw new Error(`Missing chat ${id}`);
      return { ...row, lineage: JSON.parse(row.lineage) as string[] };
    },
    thread: (id: string) =>
      db.prepare('SELECT * FROM threads WHERE chatId=?').get(id) as
        | { chatId: string; botId: string; kind: string; audience: string }
        | undefined,
    setThread: (chatId: string, botId: string, kind: string, audience: string) => {
      db.prepare('INSERT OR REPLACE INTO threads VALUES (?,?,?,?)').run(
        chatId,
        botId,
        kind,
        audience,
      );
    },
  };

  const runs = createVoiceCallRuns({
    store: store as never,
    preferences: {
      chatModel: () => ({ effective: { provider: 'openai', modelId: 'gpt-6.2-sol' } }),
    },
    startTaskChat: async (botId, account, title) => {
      seq += 1;
      const id = `task-${seq}`;
      db.prepare('INSERT INTO chats VALUES (?,?,?,?,?,?)').run(id, botId, title, null, id, '[]');
      store.setThread(id, botId, 'task', `account:${account}`);
      return { id };
    },
    submit: async (chatId, content, requestId, _parent, options) => {
      submitted.push({ chatId, requestId, content, source: options.source });
      db.prepare('INSERT INTO runs VALUES (?,?,?,?,?)').run(
        'run-summary-1',
        chatId,
        'run-summary-1',
        requestId,
        'completed',
      );
    },
    monitor: async () => ({
      entries: [
        {
          id: 10,
          kind: 'botroom.input',
          data: { runId: 'run-summary-1' },
          model: [{ role: 'user', content: 'wrap up' }],
        },
        {
          id: 11,
          kind: 'pi.assistant',
          model: [
            {
              role: 'assistant',
              stopReason: 'stop',
              content: [
                {
                  type: 'text',
                  text: 'Call summary: cleared security alerts and started onboarding docs.',
                },
              ],
            },
          ],
        },
      ],
    }),
    conversation: async () => ({ submit: async () => {} }),
    deskMessage: () => async (chatId, msg) => {
      delivered.push({ chatId, text: msg.text, origin: msg.origin, taskChatId: msg.taskChatId });
    },
    live: { touch() {} },
  });

  const callChatId = await runs.startVoiceCallChat('desk-1', ACCOUNT);
  assert.equal(callChatId, 'task-1');
  assert.equal(store.chat(callChatId).parentId, 'desk-1');
  assert.equal(store.chat(callChatId).rootId, 'desk-1');
  assert.equal(store.thread(callChatId)?.kind, 'task');

  await runs.postCallSummary({
    deskChatId: 'desk-1',
    account: ACCOUNT,
    callId: 'call-42',
    botId: 'bot-pa',
    botName: 'PA',
    personName: 'Alex',
    durationSec: 185,
    opening: 'Noon brief notes',
    liveActions: ['Turn off lights -> Done'],
    turns: [
      { role: 'assistant', text: 'Ready for your brief?', at: 1798632127000 },
      {
        role: 'user',
        text: 'Yes, please handle the onboarding documents after we hang up.',
        at: 1798632132000,
      },
    ],
  });

  assert.equal(submitted.length, 1);
  assert.equal(submitted[0]?.chatId, 'task-2');
  assert.equal(submitted[0]?.requestId, 'call_summary_call-42');
  assert.equal(submitted[0]?.source, 'owner');
  assert.match(submitted[0]?.content ?? '', /Live attempts, not proof of completion/);
  assert.match(submitted[0]?.content ?? '', /<call_transcript>/);
  assert.match(
    formatCallTranscript([{ role: 'user', text: 'Hello', at: 1798632132000 }], {
      botName: 'PA',
      personName: 'Alex',
    }),
    /Alex: Hello/,
  );
  assert.match(
    buildPostCallWrapUpPrompt({
      deskChatId: 'desk-1',
      account: ACCOUNT,
      callId: 'call-42',
      botId: 'bot-pa',
      botName: 'PA',
      durationSec: 30,
      turns: [{ role: 'user', text: 'Hi', at: 1798632132000 }],
    }),
    /post ONE clear summary in chat/,
  );

  await runs.deliverCallSummary({
    id: 'run-summary-1',
    chatId: 'task-2',
    rootRunId: 'run-summary-1',
    requestId: 'call_summary_call-42',
    status: 'completed',
  } as never);

  assert.equal(delivered.length, 1);
  assert.equal(delivered[0]?.chatId, 'desk-1');
  assert.equal(delivered[0]?.origin, 'call');
  assert.equal(delivered[0]?.taskChatId, 'task-2');
  assert.match(delivered[0]?.text ?? '', /Call summary: cleared security alerts/);
});

test('OpenAI Realtime blocks end_call while background lookups are running or unreported until caller allows ending', async (t) => {
  const received: Array<Record<string, unknown>> = [];
  let upstreamSocket: WebSocket | null = null;
  const wss = new WebSocketServer({ noServer: true });
  const httpServer = http.createServer();
  httpServer.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      upstreamSocket = ws;
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        received.push(parsed);
        if (parsed.type === 'session.update') {
          ws.send(JSON.stringify({ type: 'session.updated' }));
        }
      });
    });
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    wss.close();
    httpServer.close();
  });
  const port = (httpServer.address() as { port: number }).port;

  let resolveLookup: ((value: string) => void) | null = null;
  const endReasons: string[] = [];
  const spokenLookups: string[] = [];
  let audioChunks = 0;

  const driver = createOpenAiCompatibleRealtimeDriver(
    'openai-live',
    {
      engine: 'openai-live',
      model: 'gpt-realtime-2.1',
      voice: 'marin',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Base prompt',
      language: 'en',
      apiKey: 'sk-test-key',
      providerConfig: {},
    },
    {
      onReady() {},
      onPhase() {},
      onAudioOut() {
        audioChunks += 1;
      },
      onAudioClear() {},
      onAudioDone() {},
      onUserTranscript() {},
      onAssistantTranscript() {},
      onToolStatus() {},
      onToolCall() {
        return new Promise<string>((resolve) => {
          resolveLookup = resolve;
        });
      },
      onLookupsSpoken(ids) {
        spokenLookups.push(...ids);
      },
      onEndCall(reason) {
        endReasons.push(reason ?? '');
      },
      onError() {},
    },
    (_url, headers) => new WebSocket(`ws://127.0.0.1:${port}`, { headers }),
  );
  t.after(() => driver.close());

  await driver.connect();

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'lookup_pending',
      name: 'botroom_act',
      arguments: JSON.stringify({
        request: 'Check renewal email',
        status_label: 'Checking renewal email',
      }),
    }),
  );
  await until(() => resolveLookup !== null);

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'end_blocked_active',
      name: 'end_call',
      arguments: JSON.stringify({ reason: 'Caller said done' }),
    }),
  );
  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'end_blocked_active',
    ),
  );
  const blockedActiveMsg = received.find(
    (msg) =>
      msg.type === 'conversation.item.create' &&
      (msg.item as { call_id?: string })?.call_id === 'end_blocked_active',
  );
  const blockedActive = JSON.parse(
    String((blockedActiveMsg?.item as { output?: string })?.output ?? '{}'),
  );
  assert.equal(blockedActive.status, 'cannot_end_yet');
  assert.equal(blockedActive.reason, 'lookups_still_running');
  assert.deepEqual(blockedActive.active_lookups, ['Checking renewal email']);
  assert.equal(endReasons.length, 0);

  upstreamSocket!.send(JSON.stringify({ type: 'response.created' }));
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio.delta',
      delta: Buffer.from([1, 2, 3, 4]).toString('base64'),
    }),
  );
  await until(() => audioChunks >= 1);

  resolveLookup!('Both templates are ready to download.');
  await new Promise((resolve) => setTimeout(resolve, 25));

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'end_blocked_unreported',
      name: 'end_call',
      arguments: JSON.stringify({ reason: 'Wrapping up', caller_allowed_end: true }),
    }),
  );
  upstreamSocket!.send(JSON.stringify({ type: 'response.output_audio.done' }));
  upstreamSocket!.send(
    JSON.stringify({ type: 'response.done', response: { status: 'completed' } }),
  );
  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'end_blocked_unreported',
    ),
  );
  const blockedUnreportedMsg = received.find(
    (msg) =>
      msg.type === 'conversation.item.create' &&
      (msg.item as { call_id?: string })?.call_id === 'end_blocked_unreported',
  );
  const blockedUnreported = JSON.parse(
    String((blockedUnreportedMsg?.item as { output?: string })?.output ?? '{}'),
  );
  assert.equal(blockedUnreported.status, 'cannot_end_yet');
  assert.equal(blockedUnreported.reason, 'unreported_lookup_results');
  assert.match(JSON.stringify(blockedUnreported.results), /Both templates are ready to download/);
  assert.equal(endReasons.length, 0);

  const outputOf = (callId: string) => {
    const item = received
      .map((msg) => msg.item as { call_id?: string; output?: string } | undefined)
      .find((entry) => entry?.call_id === callId);
    return JSON.parse(item?.output ?? '{}');
  };
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'end_blocked_silent_retry',
      name: 'end_call',
      arguments: JSON.stringify({ reason: 'Wrapping up', caller_allowed_end: true }),
    }),
  );
  await until(() => outputOf('end_blocked_silent_retry').status !== undefined);
  assert.equal(outputOf('end_blocked_silent_retry').reason, 'unreported_lookup_results');
  assert.deepEqual(spokenLookups, []);

  upstreamSocket!.send(JSON.stringify({ type: 'response.created' }));
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio.delta',
      delta: Buffer.from([1, 2, 3, 4]).toString('base64'),
    }),
  );
  upstreamSocket!.send(
    JSON.stringify({ type: 'response.done', response: { status: 'completed' } }),
  );
  await until(() => audioChunks >= 2);
  await new Promise((resolve) => setTimeout(resolve, 25));

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'lookup_second',
      name: 'botroom_act',
      arguments: JSON.stringify({
        request: 'Check billing invoice',
        status_label: 'Checking billing invoice',
      }),
    }),
  );
  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'lookup_second',
    ),
  );

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'end_allowed',
      name: 'end_call',
      arguments: JSON.stringify({
        reason: 'Caller said put it in chat',
        caller_allowed_end: true,
      }),
    }),
  );
  await until(() => endReasons.length === 1);
  assert.deepEqual(endReasons, ['Caller said put it in chat']);
  assert.deepEqual(spokenLookups, ['lookup_pending']);

  const wrapPrompt = buildPostCallWrapUpPrompt({
    deskChatId: 'desk-1',
    account: ACCOUNT,
    callId: 'call-99',
    botId: 'bot-pa',
    botName: 'PA',
    durationSec: 120,
    unresolvedLookups: ['Check billing invoice'],
    turns: [{ role: 'user', text: 'Hang up and put it in chat.', at: 1798632132000 }],
  });
  assert.match(wrapPrompt, /Lookups started during the call that did not finish before hangup/);
  assert.match(wrapPrompt, /Check billing invoice/);
});

test('Gemini Live blocks end_call while a background lookup is still running unless caller_allowed_end is true', async (t) => {
  const received: Array<Record<string, unknown>> = [];
  let upstreamSocket: WebSocket | null = null;
  const wss = new WebSocketServer({ noServer: true });
  const httpServer = http.createServer();
  httpServer.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      upstreamSocket = ws;
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        received.push(parsed);
        if ('setup' in parsed) {
          ws.send(JSON.stringify({ setupComplete: {} }));
        }
      });
    });
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    wss.close();
    httpServer.close();
  });
  const port = (httpServer.address() as { port: number }).port;

  const endReasons: string[] = [];
  const driver = createGeminiLiveDriver(
    {
      engine: 'gemini-live',
      model: 'gemini-2.5-flash-native-audio-preview-12-2025',
      voice: 'Puck',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Base prompt',
      language: 'en',
      apiKey: 'AIzaTestKey1234567890',
      providerConfig: {},
    },
    {
      onReady() {},
      onPhase() {},
      onAudioOut() {},
      onAudioClear() {},
      onAudioDone() {},
      onUserTranscript() {},
      onAssistantTranscript() {},
      onToolStatus() {},
      onToolCall() {
        return new Promise<string>(() => {});
      },
      onEndCall(reason) {
        endReasons.push(reason ?? '');
      },
      onError() {},
    },
    () => new WebSocket(`ws://127.0.0.1:${port}`),
  );
  t.after(() => driver.close());

  await driver.connect();
  upstreamSocket!.send(
    JSON.stringify({
      toolCall: {
        functionCalls: [
          {
            id: 'gem_lookup',
            name: 'botroom_act',
            args: { request: 'Check flight status', status_label: 'Checking flight' },
          },
        ],
      },
    }),
  );
  await until(() =>
    received.some((msg) => Boolean((msg as { toolResponse?: unknown }).toolResponse)),
  );

  upstreamSocket!.send(
    JSON.stringify({
      toolCall: {
        functionCalls: [{ id: 'gem_end_1', name: 'end_call', args: { reason: 'Done' } }],
      },
    }),
  );
  await until(
    () =>
      received.filter((msg) => Boolean((msg as { toolResponse?: unknown }).toolResponse)).length >=
      2,
  );
  const responses = received.filter((msg) =>
    Boolean((msg as { toolResponse?: unknown }).toolResponse),
  ) as Array<{
    toolResponse: { functionResponses: Array<{ id: string; response: { output: string } }> };
  }>;
  const blocked = JSON.parse(responses[1]!.toolResponse.functionResponses[0]!.response.output);
  assert.equal(blocked.status, 'cannot_end_yet');
  assert.equal(blocked.reason, 'lookups_still_running');
  assert.equal(endReasons.length, 0);

  upstreamSocket!.send(
    JSON.stringify({
      toolCall: {
        functionCalls: [
          {
            id: 'gem_end_2',
            name: 'end_call',
            args: { reason: 'Caller allowed hangup', caller_allowed_end: true },
          },
        ],
      },
    }),
  );
  await until(
    () =>
      received.filter((msg) => Boolean((msg as { toolResponse?: unknown }).toolResponse)).length >=
      3,
  );
  const allowed = JSON.parse(
    responses.length >= 3 ? responses[2]!.toolResponse.functionResponses[0]!.response.output : '{}',
  );
  const latestResp = received
    .filter((msg) => Boolean((msg as { toolResponse?: unknown }).toolResponse))
    .at(-1) as { toolResponse: { functionResponses: Array<{ response: { output: string } }> } };
  assert.equal(
    JSON.parse(latestResp.toolResponse.functionResponses[0]!.response.output).status,
    'ending_call',
  );
  assert.equal(typeof allowed, 'object');
});

test('new speech never inherits a previous confirmation', () => {
  const speech = createCallerTranscriptTracker();
  speech.completed('Yes');
  speech.speechStarted();
  assert.equal(speech.current(), undefined);
  speech.delta('No');
  assert.equal(speech.current(), 'No');
  speech.completed('No');
  assert.equal(speech.pending(), '');
  speech.delta('Next');
  assert.equal(speech.current(), 'Next');
});
test('slow action releases the conversation without cancelling the work', async () => {
  let finish!: (value: string) => void;
  const work = new Promise<string>((resolve) => {
    finish = resolve;
  });
  assert.match(await waitForLiveAction(work, 5), /pending/);
  finish('Approval required');
  assert.equal(await waitForLiveAction(work), 'Approval required');
});
