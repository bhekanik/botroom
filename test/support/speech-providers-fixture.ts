import { createServer } from 'node:http';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MP3, silentWav } from './voice-fixture.ts';

export const OPENAI_KEY = 'sk-' + 'o'.repeat(40);
export const GEMINI_KEY = 'AIza' + 'g'.repeat(35);
export const ELEVEN_KEY = 'sk_' + 'e'.repeat(36);
export const CARTESIA_KEY = 'sk_car_' + 'c'.repeat(30);
export const LOCAL_TOKEN = 'local-token-123';

export function serviceAccount(projectId = 'botroom-test-project') {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const json = JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    client_email: `bot@${projectId}.iam.gserviceaccount.com`,
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    token_uri: 'https://evil.example/token',
  });
  return { json, publicKey, projectId };
}

export type ProviderCall = {
  method: string | undefined;
  path: string;
  query: Record<string, string>;
  headers: IncomingHttpHeaders;
  bytes: number;
  body?: Record<string, unknown>;
  fields?: Record<string, FormDataEntryValue>;
  list?: [string, FormDataEntryValue][];
  file?: { name: string; type: string; size: number } | null;
  grant?: string | null;
  claim?: unknown;
  contentBytes?: number;
  voice?: string | undefined;
  auth?: string;
};

export async function fakeSpeechProviders({ account = serviceAccount(), port = 0 } = {}) {
  const calls: ProviderCall[] = [];
  const state: {
    fail: Record<string, number>;
    offline: boolean;
    delayMs: number;
    transcript: string;
    duration: number;
  } = { fail: {}, offline: false, delayMs: 0, transcript: ' Sawubona, unjani. ', duration: 7.5 };
  const TOKEN = 'ya29.fake-access-token';
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    const raw = await new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
    const call: ProviderCall = {
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: req.headers,
      bytes: raw.length,
    };
    calls.push(call);
    const send = (status: number, body: unknown, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type });
      res.end(
        Buffer.isBuffer(body) ? body : typeof body === 'string' ? body : JSON.stringify(body),
      );
    };
    const json = (): Record<string, unknown> => {
      try {
        return JSON.parse(raw.toString('utf8'));
      } catch {
        return {};
      }
    };
    const form = async () => {
      const f = await new Request('http://x/', {
        method: 'POST',
        headers: req.headers as Record<string, string>,
        body: Readable.toWeb(Readable.from([raw])) as ReadableStream,
        duplex: 'half',
      } as RequestInit).formData();
      const file = f.get('file') as File | null;
      return {
        fields: Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === 'string')),
        list: [...f.entries()].filter(([, v]) => typeof v === 'string'),
        file: file && { name: file.name, type: file.type, size: file.size },
      };
    };
    const name = url.pathname.split('/')[1]!;
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    const need = (ok: boolean) => {
      if (!ok) {
        send(401, {
          error: { message: `bad credentials ${bearer} ${req.headers['x-goog-api-key'] ?? ''}` },
        });
        return false;
      }
      return true;
    };
    if (state.delayMs) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    const failing = state.fail[url.pathname] ?? state.fail[name];
    if (failing && failing !== 200)
      return send(failing, { error: { message: 'secret provider detail' } });
    const selfHosted = name === 'kokoro' || name === 'caramel' || name === 'whisper';
    if (selfHosted && state.offline) return send(502, { error: 'bad gateway' });

    if (name === 'openai') {
      if (!need(bearer === OPENAI_KEY)) return;
      if (url.pathname === '/openai/models') return send(200, { data: [] });
      if (url.pathname === '/openai/audio/speech') {
        call.body = json();
        return send(200, MP3, 'audio/mpeg');
      }
      if (url.pathname === '/openai/audio/transcriptions') {
        Object.assign(call, await form());
        return send(200, { text: state.transcript, languages: [{ code: 'en' }] });
      }
    }
    if (name === 'gemini') {
      if (!need(req.headers['x-goog-api-key'] === GEMINI_KEY)) return;
      if (url.pathname === '/gemini/v1beta/models') return send(200, { models: [] });
      if (url.pathname === '/gemini/v1beta/interactions') {
        call.body = json();
        return send(200, {
          steps: [
            { type: 'user_input', content: [] },
            {
              type: 'model_output',
              content: [
                { type: 'audio', mime_type: 'audio/wav', data: silentWav().toString('base64') },
              ],
            },
          ],
        });
      }
    }
    if (name === 'google-oauth') {
      const params = new URLSearchParams(raw.toString('utf8'));
      call.grant = params.get('grant_type');
      const [head, claim, sig] = (params.get('assertion') ?? '').split('.');
      const ok = createVerify('RSA-SHA256')
        .update(`${head}.${claim}`)
        .verify(account.publicKey, Buffer.from(sig ?? '', 'base64url'));
      call.claim = ok ? JSON.parse(Buffer.from(claim!, 'base64url').toString('utf8')) : null;
      if (!ok) return send(400, { error: 'invalid_grant' });
      return send(200, { access_token: TOKEN, expires_in: 3600, token_type: 'Bearer' });
    }
    if (name === 'google-tts') {
      if (!need(bearer === TOKEN)) return;
      call.body = json();
      return send(200, { audioContent: MP3.toString('base64') });
    }
    if (name === 'google-stt') {
      if (!need(bearer === TOKEN)) return;
      call.body = json();
      call.contentBytes = Buffer.from((call.body.content ?? '') as string, 'base64').length;
      delete call.body.content;
      return send(200, {
        results: [
          { alternatives: [{ transcript: 'Sawubona' }] },
          { alternatives: [{ transcript: 'unjani' }] },
        ],
        metadata: { totalBilledDuration: `${Math.ceil(state.duration)}s` },
      });
    }
    if (name === 'elevenlabs') {
      if (!need(req.headers['xi-api-key'] === ELEVEN_KEY)) return;
      if (url.pathname === '/elevenlabs/v1/models') return send(200, []);
      if (url.pathname.startsWith('/elevenlabs/v1/text-to-speech/')) {
        call.body = json();
        call.voice = url.pathname.split('/').pop();
        return send(200, MP3, 'audio/mpeg');
      }
    }
    if (name === 'cartesia') {
      if (!need(bearer === CARTESIA_KEY)) return;
      if (url.pathname === '/cartesia/voices')
        return send(200, { data: [], has_more: false, next_page: null });
      if (url.pathname === '/cartesia/tts/bytes') {
        call.body = json();
        return send(200, MP3, 'audio/mpeg');
      }
    }
    if (selfHosted) {
      if (url.pathname === `/${name}/health`) return send(200, { status: 'ok' });
      call.auth = bearer;
      if (url.pathname === '/kokoro/v1/audio/speech') {
        call.body = json();
        return send(200, MP3, 'audio/mpeg');
      }
      if (url.pathname === '/caramel/v1/audio/speech') {
        call.body = json();
        return send(200, MP3, 'audio/mpeg');
      }
      if (url.pathname === '/whisper/v1/audio/transcriptions') {
        Object.assign(call, await form());
        return send(200, {
          text: state.transcript,
          duration: state.duration,
          segments: [{ end: state.duration, no_speech_prob: 0.01 }],
        });
      }
    }
    return send(404, {});
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const endpoints = {
    openai: `${origin}/openai`,
    gemini: `${origin}/gemini`,
    'google-oauth': `${origin}/google-oauth/token`,
    'google-tts': `${origin}/google-tts`,
    'google-stt': `${origin}/google-stt`,
    elevenlabs: `${origin}/elevenlabs`,
    cartesia: `${origin}/cartesia`,
  };
  return {
    calls,
    state,
    origin,
    endpoints,
    account,
    kokoroUrl: `${origin}/kokoro`,
    caramelUrl: `${origin}/caramel`,
    whisperUrl: `${origin}/whisper`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
