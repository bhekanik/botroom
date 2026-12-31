import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceCallRuns } from '../../server/runtime/wire/voice-call-runs.ts';
import {
  buildPostCallWrapUpPrompt,
  CALL_OMITTED_MARKER,
  formatCallTranscript,
  type PostCallSummaryInput,
} from '../../server/voice/index.ts';
import { fake } from '../support/fake.ts';

const at = 1_800_000_000_000;
const longCall = Array.from({ length: 400 }, (_, index) => ({
  role: index % 2 ? ('assistant' as const) : ('user' as const),
  text: `Turn ${index}. ${'word '.repeat(50)}`,
  at: at + index * 1_000,
}));
const input: PostCallSummaryInput = {
  deskChatId: 'desk',
  account: 'owner',
  callId: 'call-1',
  botId: 'bot-1',
  botName: 'PA',
  durationSec: 60,
  turns: [{ role: 'user', text: 'Move the dentist.', at }],
};

test('a long call keeps its opening and its closing and marks the gap', () => {
  const text = formatCallTranscript(longCall, { botName: 'PA', personName: 'Alex' });
  assert.ok(text.length < 40_000);
  assert.match(text, /Alex: Turn 0\./);
  assert.match(text, /PA: Turn 399\./);
  assert.equal(text.split(CALL_OMITTED_MARKER).length, 2);
});

test('the wrap-up says when the transcript is incomplete and holds back unclear actions', () => {
  const complete = buildPostCallWrapUpPrompt(input);
  assert.match(complete, /full recorded transcript/);
  assert.doesNotMatch(complete, /incomplete|middle of call omitted/);

  for (const turns of [
    longCall,
    [{ role: 'user' as const, text: `Cancel it. ${'blah '.repeat(2_000)}Keep it.`, at }],
  ]) {
    const partial = buildPostCallWrapUpPrompt({ ...input, turns });
    assert.doesNotMatch(partial, /full recorded transcript|full transcript/);
    assert.match(partial, /which is incomplete/);
    assert.match(partial, /Do not carry out an action if its details are ambiguous/);
  }
});

test('the wrap-up carries unheard answers as data and says when the transcript was lost', () => {
  const prompt = buildPostCallWrapUpPrompt({
    ...input,
    unspokenLookups: [{ request: 'Check the invoice', answer: `Paid.\n${'x'.repeat(5_000)}` }],
    transcriptSaved: false,
  });
  assert.match(prompt, /did not hear in full/);
  assert.match(prompt, /"request":"Check the invoice","answer":"Paid\.\\n/);
  assert.ok(prompt.length < 9_000);
  assert.match(prompt, /transcript could not be saved/);
});

test('a wrap-up that cannot start tells the person in the desk chat', async () => {
  const posted: Array<{ chatId: string; text: string; origin: string; callId?: string | null }> =
    [];
  const runs = createVoiceCallRuns(
    fake<Parameters<typeof createVoiceCallRuns>[0]>({
      store: { chat: () => ({ id: 'desk', botId: 'bot-1', rootId: 'desk', lineage: [] }) },
      preferences: { chatModel: () => ({ effective: null }) },
      startTaskChat: async () => {
        throw new Error('model is offline');
      },
      deskMessage: () => async (chatId: string, message: { text: string; origin: string }) => {
        posted.push({ chatId, ...message });
      },
      live: { touch() {} },
    }),
  );
  await assert.rejects(runs.postCallSummary(input), /model is offline/);
  await assert.rejects(runs.postCallSummary({ ...input, transcriptSaved: false }));
  assert.equal(posted.length, 2);
  assert.equal(posted[0]!.chatId, 'desk');
  assert.equal(posted[0]!.origin, 'call');
  assert.equal(posted[0]!.callId, 'call-1');
  assert.match(posted[0]!.text, /The transcript is saved/);
  assert.match(posted[1]!.text, /transcript was not saved/);
});
