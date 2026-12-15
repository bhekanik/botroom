import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { TTS, STT } from '../../server/voice/speech-adapters.ts';
import { providerSpec, defaultConfig } from '../../server/voice/speech-registry.ts';
import { Voice } from '../../server/voice/voice.ts';
import { serviceAccount } from '../../test/support/speech-providers-fixture.ts';
import { MP3, WEBM } from '../../test/support/voice-fixture.ts';
import { bounded, deferred, receipt, storage } from '../../test/support/paid-spend-fixture.ts';

type Deferred = { promise: Promise<unknown>; resolve: () => void };

const account = serviceAccount();
for (const [kind, adapters] of [
  ['tts', TTS],
  ['stt', STT],
] as const) {
  for (const [id, invoke] of Object.entries(adapters)) {
    for (const phase of ['before-dispatch', 'accepted', 'output']) {
      test(
        `${id}: real speech adapter transport cancellation ${phase}`,
        { timeout: 15_000 },
        async (t) => {
          const accepted = deferred() as unknown as Deferred,
            reading = deferred() as unknown as Deferred,
            disconnected = deferred() as unknown as Deferred;
          let dispatches = 0,
            activeSockets = 0,
            oauthExchanges = 0;
          const server = createServer(async (request, response) => {
            for await (const _ of request) {
            }
            if (request.url === '/oauth') {
              oauthExchanges++;
              response.writeHead(200, { 'content-type': 'application/json' });
              return response.end(
                JSON.stringify({ access_token: 'synthetic-google-access', expires_in: 3600 }),
              );
            }
            dispatches++;
            activeSockets++;
            response.on('close', () => {
              activeSockets--;
              disconnected.resolve();
            });
            const json = kind === 'stt' || id === 'google-tts' || id === 'gemini-tts';
            response.writeHead(200, { 'content-type': json ? 'application/json' : 'audio/mpeg' });
            response.flushHeaders();
            if (phase === 'output') response.write(json ? '{' : MP3.subarray(0, 2));
            accepted.resolve();
          });
          server.listen(0, '127.0.0.1');
          await once(server, 'listening');
          t.after(async () => {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
          });
          const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
          const s = storage(t),
            controller = new AbortController(),
            spec = providerSpec(id)!;
          const voice = new Voice({
            ...s,
            fetch: (url, options) => {
              assert.equal(
                new URL(url as string).origin,
                origin,
                'Only the synthetic loopback provider receives requests.',
              );
              return fetch(url, options);
            },
            endpoints: Object.fromEntries(
              [
                'openai',
                'deepgram',
                'gemini',
                'google-tts',
                'google-stt',
                'groq',
                'elevenlabs',
                'cartesia',
              ]
                .map((name) => [name, origin])
                .concat([['google-oauth', origin + '/oauth']]),
            ),
          });
          const ctx = voice.context(
            'owner',
            spec,
            {
              key: id.startsWith('google-') ? account.json : 'synthetic-provider-key',
              keyId: 'synthetic-key',
              config: { ...defaultConfig(spec), ...(spec.selfHosted ? { baseUrl: origin } : {}) },
            },
            null,
            controller.signal,
          );
          const call = ctx.call;
          ctx.call = async (...args) => {
            const response = await call(...args);
            if (phase !== 'output') return response;
            return new Response(
              response.body!.pipeThrough(
                new TransformStream({
                  transform(chunk, output) {
                    output.enqueue(chunk);
                    reading.resolve();
                  },
                }),
              ),
              { status: response.status, headers: response.headers },
            );
          };
          if (phase === 'before-dispatch') controller.abort();
          const result = assert.rejects(
            kind === 'tts'
              ? (invoke as (typeof TTS)[string])(ctx, 'Synthetic cancellation')
              : (invoke as (typeof STT)[string])(ctx, {
                  bytes: WEBM,
                  mime: 'audio/webm',
                  ext: 'webm',
                }),
          );
          if (phase !== 'before-dispatch') {
            await bounded(accepted.promise);
            if (phase === 'output') await bounded(reading.promise);
            controller.abort();
          }
          await bounded(result);
          if (phase !== 'before-dispatch') await bounded(disconnected.promise);
          assert.equal(dispatches, phase === 'before-dispatch' ? 0 : 1);
          assert.equal(activeSockets, 0);
          receipt({
            adapter: id,
            kind,
            phase,
            dispatches,
            activeSockets,
            oauthExchanges,
            outputRead: phase === 'output',
            scope:
              'Real adapter and Voice.context transport/body reader; caller accounting has separate regressions.',
            vendorOutcome: 'unobserved',
          });
        },
      );
    }
  }
}
