import test from 'node:test';
import assert from 'node:assert/strict';
import { Voice } from '../../server/voice/voice.ts';
import { WebSearch } from '../../server/tools/web-search.ts';
import { DG_A, GROQ_A, WEBM } from '../support/voice-fixture.ts';
import { fixture, storage, bounded, receipt, QUERY_KEY } from '../support/paid-spend-fixture.ts';

for (const adapter of ['speech', 'transcription', 'search']) {
  test(
    `${adapter}: caller cancellation after the provider accepted`,
    { timeout: 10_000 },
    async (t) => {
      const f = await fixture(t),
        s = storage(t);
      const controller = new AbortController();
      let transportSignal: AbortSignal | null | undefined;
      const fetchLocal: typeof fetch = async (url, init) => {
        assert.equal(
          new URL(url as string).origin,
          f.url,
          'only the loopback fixture can receive requests',
        );
        transportSignal = init!.signal;
        return fetch(url, init);
      };
      let subject: Voice | WebSearch, result: Promise<unknown>;
      if (adapter !== 'search') {
        s.keys.set('owner', 'deepgram', DG_A);
        s.keys.set('owner', 'groq', GROQ_A);
        subject = new Voice({
          ...s,
          endpoints: { deepgram: f.url, groq: f.url },
          fetch: fetchLocal,
        });
        subject.save('owner', {
          ...subject.settings('owner'),
          ttsEngine: 'deepgram',
          ttsFallback: 'browser',
          sttProvider: 'groq',
          sttFallback: 'deepgram-stt',
        });
        result =
          adapter === 'speech'
            ? subject.speak('owner', { text: 'Synthetic S48 speech', signal: controller.signal })
            : subject.transcribe('owner', {
                bytes: WEBM,
                type: 'audio/webm',
                signal: controller.signal,
              });
      } else {
        s.keys.set('owner', 'tavily', QUERY_KEY);
        subject = new WebSearch({ ...s, endpoints: { tavily: f.url }, fetch: fetchLocal });
        result = subject.search('owner', { query: 'synthetic S48' }, { signal: controller.signal });
      }
      const finished = assert.rejects(result, (error) => error === controller.signal.reason);
      await bounded(f.accepted.promise);
      const heldBefore = subject.reserved.get('owner');
      assert.ok(heldBefore! > 0);
      controller.abort();
      await bounded(finished);
      await bounded(f.disconnected.promise);
      assert.equal(f.state.calls, 1, 'cancellation never starts fallback');
      assert.equal(f.state.activeSockets, 0);
      assert.equal(transportSignal!.aborted, true);
      assert.equal(subject.reserved.get('owner') ?? 0, heldBefore);
      assert.equal(s.rows().length, 0);
      assert.equal(subject.holds.unknown('owner').length, 1);
      receipt({
        adapter,
        phase: 'accepted',
        dispatches: f.state.calls,
        activeSockets: f.state.activeSockets,
        heldBefore,
        heldAfter: subject.reserved.get('owner') ?? 0,
        rows: s.rows(),
      });
    },
  );
}
