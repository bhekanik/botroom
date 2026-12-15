import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Voice } from '../../server/voice/voice.ts';
import { DG_A, MP3, GROQ_A } from '../support/voice-fixture.ts';
import { storage, bounded, deferred, tick } from '../support/paid-spend-fixture.ts';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

type Call = { res: ServerResponse; closed: Promise<unknown>; path: string | undefined };

async function speech(t: TestContext, options = {}) {
  const s = storage(t),
    calls: Call[] = [],
    arrivals: ReturnType<typeof deferred>[] = [];
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
    }
    const closed = deferred(),
      call = { res, closed: closed.promise, path: req.url };
    res.on('close', closed.resolve);
    calls.push(call);
    arrivals[calls.length - 1]?.resolve(call);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  s.keys.set('owner', 'deepgram', DG_A);
  s.keys.set('member', 'deepgram', DG_A);
  s.keys.set('owner', 'groq', GROQ_A);
  const voice = new Voice({ ...s, endpoints: { deepgram: url, groq: url }, ...options });
  voice.save('owner', {
    ...voice.settings('owner'),
    ttsEngine: 'deepgram',
    ttsFallback: 'browser',
    sttProvider: 'groq',
  });
  const speak = (signal?: AbortSignal, account = 'owner') =>
    voice.speak(account, { text: 'Shared synthetic speech', provider: 'deepgram', signal });
  const take = (n: number) => {
    arrivals[n] ??= deferred();
    return bounded(calls[n] ? Promise.resolve(calls[n]) : (arrivals[n]!.promise as Promise<Call>));
  };
  const finish = (call: Call, bytes = MP3) => {
    call.res.writeHead(200, { 'content-type': 'audio/mpeg' });
    call.res.end(bytes);
  };
  return { ...s, voice, calls, speak, take, finish, url };
}

test('shared synthesis stays separate for each account', async (t) => {
  const h = await speech(t),
    controller = new AbortController();
  const owner = assert.rejects(h.speak(controller.signal));
  const member = h.speak(undefined, 'member');
  await h.take(0);
  const other = await h.take(1);
  controller.abort();
  await bounded(owner);
  h.finish(other);
  await bounded(member);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(
    h.db
      .prepare('SELECT account FROM cost_events')
      .all()
      .map((row) => row.account),
    ['member'],
  );
});

test('complete synthesis still records usage after the last caller cancels, and later callers get their own audio', async (t) => {
  const h = await speech(t),
    controller = new AbortController(),
    fresh = Buffer.concat([MP3, Buffer.from('fresh')]);
  const original = h.voice.fetchImpl;
  let during: ReturnType<typeof h.speak> | undefined;
  h.voice.fetchImpl = async (...args) => {
    h.voice.fetchImpl = original;
    const response = await original(...args),
      bytes = await response.arrayBuffer();
    controller.abort();
    during = h.speak();
    return new Response(bytes, { headers: response.headers });
  };
  const cancelled = assert.rejects(h.speak(controller.signal));
  h.finish(await h.take(0));
  await bounded(cancelled);
  const next = await h.take(1);
  const recorded = async () => {
    while (!h.rows().length) await tick();
    await tick();
  };
  await bounded(recorded());
  const later = h.speak();
  h.finish(next, fresh);
  for (const audio of await bounded(Promise.all([during!, later])))
    assert.deepEqual((audio as { bytes: Buffer }).bytes, fresh);
  assert.equal(h.calls.length, 2);
  assert.equal(h.rows().length, 2);
  assert.equal(h.budgets.overallSpend('owner').reservedMicros, 0);
  assert.deepEqual(h.voice.view('owner').unknownHolds, []);
});
