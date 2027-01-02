import assert from 'node:assert/strict';
import test from 'node:test';
import { createCallerTranscriptTracker } from '../../server/voice/realtime/caller-transcript.ts';
import { buildVoiceToolPrompt } from '../../server/voice/realtime/call-context.ts';
import { waitForLiveAction } from '../../server/voice/realtime/relay-turn.ts';
import { createBackgroundLookupQueue } from '../../server/voice/realtime/background-lookups.ts';
import { createToolWaitGate } from '../../server/voice/realtime/tool-wait-gate.ts';
import {
  handleOpenAiFunctionCall,
  type OpenAiToolCallHost,
} from '../../server/voice/realtime/openai-tool-calls.ts';
test('two bridge lookups for one spoken brief produce one full brief and no extra hold', async () => {
  const speech = createCallerTranscriptTracker();
  const spoken = speech.completed('Hey, can you give me a brief?');
  const queue = createBackgroundLookupQueue(() => {});
  const requests: string[] = [];
  const replies: string[] = [];
  const silent: string[] = [];
  const host: OpenAiToolCallHost = {
    config: {
      engine: 'openai-live',
      model: 'test',
      voice: 'test',
      botName: 'Assistant',
      systemPrompt: '',
      language: 'en',
      apiKey: null,
      providerConfig: {},
    },
    callbacks: {
      onReady() {},
      onPhase() {},
      onAudioOut() {},
      onAudioClear() {},
      onAudioDone() {},
      onUserTranscript() {},
      onAssistantTranscript() {},
      onToolStatus() {},
      onError() {},
      async onToolCall(call) {
        requests.push(call.request);
        return 'Checked';
      },
    },
    toolWaitGate: createToolWaitGate(true),
    callerSpeech: speech,
    backgroundLookups: queue,
    isClosed: () => false,
    isSpeaking: () => false,
    hasSpokenSinceUser: () => false,
    offerLookupResults() {},
    requestReply() {},
    sendToolOutputNow(id) {
      silent.push(id);
    },
    deliverToolOutput(id, _text, reply = true) {
      (reply ? replies : silent).push(id);
    },
    scheduleEndCall() {},
  };
  const lookup = (request: string) =>
    handleOpenAiFunctionCall(host, {
      call_id: request,
      name: 'botroom_act',
      arguments: JSON.stringify({ request }),
    });
  await Promise.all([lookup('Urgent mail'), lookup('Calendar')]);
  assert.deepEqual(requests, ['Urgent mail']);
  assert.deepEqual(replies, ['Urgent mail']);
  assert.deepEqual(silent, ['Calendar']);
  assert.equal(queue.hasActive(), false);
  assert.match(
    buildVoiceToolPrompt('Urgent mail', spoken, [], { executeNow: false }),
    /tentative events, urgent mail and due tasks/,
  );
  speech.speechStarted();
  speech.completed(spoken);
  await lookup('Another briefing');
  speech.completed('Give me a brief history of bridges and check my calendar.');
  await Promise.all([lookup('History'), lookup('Appointments')]);
  assert.equal(requests.length, 4);
});
test('only late results are offered to the live conversation, including failures', async () => {
  const results: string[] = [];
  const report = (result: string) => {
    results.push(result);
  };
  assert.equal(await waitForLiveAction(Promise.resolve('ready'), 50, report), 'ready');
  assert.deepEqual(results, []);
  let finish!: (value: string) => void;
  const slow = new Promise<string>((resolve) => {
    finish = resolve;
  });
  assert.match(await waitForLiveAction(slow, 1, report), /Execution is unconfirmed/);
  finish('Waiting for a computer');
  await slow;
  assert.deepEqual(results, ['Waiting for a computer']);
  let fail!: (reason: Error) => void;
  const error = new Promise<string>((_, reject) => {
    fail = reject;
  });
  await waitForLiveAction(error, 1, report);
  fail(new Error('offline'));
  await error.catch(() => {});
  assert.match(results[1] ?? '', /unconfirmed/);
});
