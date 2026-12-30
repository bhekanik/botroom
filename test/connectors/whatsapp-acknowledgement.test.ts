import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  openingLine,
  watchForAcknowledgement,
} from '../../server/runtime/wire/whatsapp-acknowledgement.ts';

const input = (runId: string) => ({ kind: 'botroom.input', data: { runId } });
const said = (content: unknown, stopReason = 'toolUse') => ({
  model: [{ role: 'assistant', stopReason, content }],
});
const call = (name: string) => ({ type: 'toolCall', name });
const LINE = 'I’ll check your calendar, then send tomorrow’s brief.';

describe('WhatsApp acknowledgement', () => {
  it('takes the line the bot wrote alongside its first tool call in this run', () => {
    const opening = said([{ type: 'text', text: LINE }, call('calendar_read')]);
    assert.equal(openingLine([input('old'), said('Old line.'), input('run')], 'run'), undefined);
    assert.equal(openingLine([input('run'), opening, said('Later line.')], 'run'), LINE);
    assert.equal(openingLine([input('run'), said([call('mail_search')]), opening], 'run'), null);
  });

  it('never treats an answer, a long text or a link as an acknowledgement', () => {
    assert.equal(openingLine([input('run'), said('All done.', 'stop')], 'run'), null);
    assert.equal(
      openingLine(
        [input('run'), said([{ type: 'text', text: 'It is on Friday.' }, call('run_outcome')])],
        'run',
      ),
      null,
    );
    assert.equal(openingLine([input('run'), said('x'.repeat(301))], 'run'), null);
    assert.equal(openingLine([input('run'), said('See https://example.org')], 'run'), null);
  });

  it('sends once, and sends nothing after the turn has finished', async () => {
    const sent: string[] = [];
    const reads = [undefined, LINE, LINE];
    const watch = (read: () => Promise<string | null | undefined>) =>
      watchForAcknowledgement({
        pollMs: 1,
        read,
        send: async (text) => sent.push(text),
        failed: (error) => assert.fail(String(error)),
      });
    const first = watch(async () => reads.shift());
    while (!sent.length) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(await first.stop(), LINE);

    let answer: (line: string) => void = () => {};
    let reading: () => void = () => {};
    const started = new Promise<void>((resolve) => (reading = resolve));
    const late = watch(() => {
      reading();
      return new Promise<string>((resolve) => (answer = resolve));
    });
    await started;
    const stopping = late.stop();
    answer(LINE);
    assert.equal(await stopping, null);
    assert.deepEqual(sent, [LINE]);
  });
});
