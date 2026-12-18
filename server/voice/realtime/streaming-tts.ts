import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { formatTextForCaramel, stripCaramelAnnotations } from '../caramel-text.ts';
import { CARTESIA_VERSION } from '../speech-adapters.ts';
import type { Voice } from '../voice.ts';
import { CLIENT_OUTPUT_RATE, resamplePcm16, stripWavHeaderIfPresent } from './protocol.ts';
import { readSpeechCredential } from './resolve-engine.ts';

export type StreamingTtsBackend =
  | 'caramel-pcm'
  | 'deepgram-ws'
  | 'cartesia-ws'
  | 'elevenlabs-ws'
  | 'openai-pcm'
  | 'configured';

export type StreamingTtsOptions = {
  voice: Voice;
  account: string;
  chatId?: string | null;
  botVoice?: string | null;
  preferred: string;
  onPcm24k: (chunk: Buffer) => void;
};

export type StreamingTtsPlayer = {
  backend: StreamingTtsBackend;
  speakChunk: (text: string, signal: AbortSignal) => Promise<void>;
  clear: () => void;
  close: () => void;
};

export function pickStreamingTtsBackend(
  voice: Voice,
  account: string,
  preferred: string,
): StreamingTtsBackend {
  const has = (cred: string) => !!readSpeechCredential(voice, account, cred);
  const hasCaramel = Boolean(voice.providerConfig(account, 'caramel').baseUrl);
  if (preferred === 'caramel-pcm' && hasCaramel) return 'caramel-pcm';
  if (preferred === 'deepgram-ws' && has('deepgram')) return 'deepgram-ws';
  if (preferred === 'cartesia-ws' && has('cartesia')) return 'cartesia-ws';
  if (preferred === 'elevenlabs-ws' && has('elevenlabs')) return 'elevenlabs-ws';
  if (preferred === 'openai-pcm' && has('openai')) return 'openai-pcm';
  if (preferred === 'configured') return 'configured';

  const s = voice.settings(account);
  if (s.ttsEngine === 'caramel' && hasCaramel) return 'caramel-pcm';
  if (s.ttsEngine === 'cartesia' && has('cartesia')) return 'cartesia-ws';
  if (s.ttsEngine === 'elevenlabs' && has('elevenlabs')) return 'elevenlabs-ws';
  if (s.ttsEngine === 'deepgram' && has('deepgram')) return 'deepgram-ws';
  if (s.ttsEngine === 'openai-tts' && has('openai')) return 'openai-pcm';

  if (has('cartesia')) return 'cartesia-ws';
  if (has('elevenlabs')) return 'elevenlabs-ws';
  if (has('deepgram')) return 'deepgram-ws';
  if (has('openai')) return 'openai-pcm';
  if (hasCaramel) return 'caramel-pcm';
  return 'configured';
}

export function createStreamingTtsPlayer(options: StreamingTtsOptions): StreamingTtsPlayer {
  const { voice, account, botVoice, onPcm24k } = options;
  const backend = pickStreamingTtsBackend(voice, account, options.preferred);
  const settings = voice.settings(account);
  let activeSocket: WebSocket | null = null;
  let closed = false;

  function abortSocket(): void {
    const s = activeSocket;
    activeSocket = null;
    if (!s) return;
    try {
      if (s.readyState === WebSocket.OPEN && backend === 'deepgram-ws') {
        s.send(JSON.stringify({ type: 'Clear' }));
      }
      s.terminate();
    } catch {}
  }

  async function speakDeepgramWs(text: string, signal: AbortSignal): Promise<void> {
    const key = readSpeechCredential(voice, account, 'deepgram');
    if (!key) throw new Error('Deepgram API key missing.');
    const model = botVoice || settings.voice || 'aura-2-thalia-en';
    const url = `wss://api.deepgram.com/v1/speak?model=${encodeURIComponent(model)}&encoding=linear16&sample_rate=${CLIENT_OUTPUT_RATE}`;

    await new Promise<void>((resolve, reject) => {
      if (signal.aborted || closed) return resolve();
      const ws = new WebSocket(url, { headers: { Authorization: `Token ${key}` } });
      activeSocket = ws;
      let done = false;

      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        if (activeSocket === ws) activeSocket = null;
        signal.removeEventListener('abort', onAbort);
        try {
          ws.close();
        } catch {}
        if (err && !signal.aborted && !closed) reject(err);
        else resolve();
      };

      const onAbort = () => {
        try {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'Clear' }));
          ws.terminate();
        } catch {}
        finish();
      };
      signal.addEventListener('abort', onAbort, { once: true });

      ws.on('open', () => {
        if (signal.aborted || closed) return finish();
        ws.send(JSON.stringify({ type: 'Speak', text }));
        ws.send(JSON.stringify({ type: 'Flush' }));
      });

      ws.on('message', (data, isBinary) => {
        if (signal.aborted || closed) return;
        if (isBinary) {
          const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
          if (buf.length > 0) onPcm24k(buf);
          return;
        }
        try {
          const msg = JSON.parse(data.toString('utf8')) as { type?: string };
          if (msg.type === 'Flushed') finish();
        } catch {}
      });

      ws.on('error', (err) =>
        finish(err instanceof Error ? err : new Error('Deepgram TTS error.')),
      );
      ws.on('close', () => finish());
    });
  }

  async function speakCartesiaWs(text: string, signal: AbortSignal): Promise<void> {
    const key = readSpeechCredential(voice, account, 'cartesia');
    if (!key) throw new Error('Cartesia API key missing.');
    const cfg = voice.providerConfig(account, 'cartesia');
    const url = `wss://api.cartesia.ai/tts/websocket?api_key=${encodeURIComponent(key)}&cartesia_version=${encodeURIComponent(CARTESIA_VERSION)}`;

    await new Promise<void>((resolve, reject) => {
      if (signal.aborted || closed) return resolve();
      const ws = new WebSocket(url);
      activeSocket = ws;
      let done = false;

      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        if (activeSocket === ws) activeSocket = null;
        signal.removeEventListener('abort', onAbort);
        try {
          ws.close();
        } catch {}
        if (err && !signal.aborted && !closed) reject(err);
        else resolve();
      };

      const onAbort = () => {
        try {
          ws.terminate();
        } catch {}
        finish();
      };
      signal.addEventListener('abort', onAbort, { once: true });

      ws.on('open', () => {
        if (signal.aborted || closed) return finish();
        ws.send(
          JSON.stringify({
            model_id: cfg.model || 'sonic-3',
            transcript: text,
            voice: { mode: 'id', id: cfg.voiceId || 'a0e99841-438c-4a64-b679-ae501e7d6091' },
            context_id: randomUUID(),
            output_format: {
              container: 'raw',
              encoding: 'pcm_s16le',
              sample_rate: CLIENT_OUTPUT_RATE,
            },
          }),
        );
      });

      ws.on('message', (data) => {
        if (signal.aborted || closed) return;
        try {
          const msg = JSON.parse(data.toString('utf8')) as {
            type?: string;
            data?: string;
            done?: boolean;
          };
          if (msg.data) onPcm24k(Buffer.from(msg.data, 'base64'));
          if (msg.done || msg.type === 'done') finish();
        } catch {}
      });

      ws.on('error', (err) =>
        finish(err instanceof Error ? err : new Error('Cartesia TTS error.')),
      );
      ws.on('close', () => finish());
    });
  }

  async function speakElevenLabsWs(text: string, signal: AbortSignal): Promise<void> {
    const key = readSpeechCredential(voice, account, 'elevenlabs');
    if (!key) throw new Error('ElevenLabs API key missing.');
    const cfg = voice.providerConfig(account, 'elevenlabs');
    const voiceId = cfg.voiceId || '21m00Tcm4TlvDq8ikWAM';
    const modelId = cfg.model || 'eleven_flash_v2_5';
    const url = `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream-input?model_id=${encodeURIComponent(modelId)}&output_format=pcm_24000`;

    await new Promise<void>((resolve, reject) => {
      if (signal.aborted || closed) return resolve();
      const ws = new WebSocket(url, { headers: { 'xi-api-key': key } });
      activeSocket = ws;
      let done = false;

      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        if (activeSocket === ws) activeSocket = null;
        signal.removeEventListener('abort', onAbort);
        try {
          ws.close();
        } catch {}
        if (err && !signal.aborted && !closed) reject(err);
        else resolve();
      };

      const onAbort = () => {
        try {
          ws.terminate();
        } catch {}
        finish();
      };
      signal.addEventListener('abort', onAbort, { once: true });

      ws.on('open', () => {
        if (signal.aborted || closed) return finish();
        ws.send(JSON.stringify({ text: ' ', try_trigger_generation: true }));
        ws.send(JSON.stringify({ text: `${text} `, try_trigger_generation: true }));
        ws.send(JSON.stringify({ text: '' }));
      });

      ws.on('message', (data) => {
        if (signal.aborted || closed) return;
        try {
          const msg = JSON.parse(data.toString('utf8')) as { audio?: string; isFinal?: boolean };
          if (msg.audio) onPcm24k(Buffer.from(msg.audio, 'base64'));
          if (msg.isFinal) finish();
        } catch {}
      });

      ws.on('error', (err) =>
        finish(err instanceof Error ? err : new Error('ElevenLabs TTS error.')),
      );
      ws.on('close', () => finish());
    });
  }

  async function speakOpenAiPcm(text: string, signal: AbortSignal): Promise<void> {
    const key = readSpeechCredential(voice, account, 'openai');
    if (!key) throw new Error('OpenAI API key missing.');
    const cfg = voice.providerConfig(account, 'openai-tts');
    const response = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: cfg.model || 'gpt-4o-mini-tts',
        voice: cfg.voice || 'marin',
        input: text,
        response_format: 'pcm',
      }),
      signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`OpenAI TTS failed (${response.status}).`);
    }
    const reader = response.body.getReader();
    let carry = Buffer.alloc(0);
    while (!signal.aborted && !closed) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      const combined = carry.length
        ? Buffer.concat([carry, Buffer.from(value)])
        : Buffer.from(value);
      const evenLen = combined.length - (combined.length % 2);
      if (evenLen > 0) onPcm24k(combined.subarray(0, evenLen));
      carry = combined.subarray(evenLen);
    }
  }

  async function speakCaramelPcm(text: string, signal: AbortSignal): Promise<void> {
    const cfg = voice.providerConfig(account, 'caramel');
    if (!cfg.baseUrl) throw new Error('Caramel-2 server address missing.');
    const key = readSpeechCredential(voice, account, 'caramel');
    const selectedVoice =
      botVoice === 'caramel-2-female' || botVoice === 'caramel-2-male'
        ? botVoice
        : cfg.voice || 'caramel-2-female';
    const transport = voice.transport({
      baseUrl: cfg.baseUrl,
      reachVia: cfg.reachVia || null,
    });
    const response = await transport.fetch(`${cfg.baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        ...(key ? { authorization: `Bearer ${key}` } : {}),
        'content-type': 'application/json',
        accept: 'audio/pcm',
      },
      body: JSON.stringify({
        model: cfg.model || 'caramel-2',
        voice: selectedVoice,
        input: text,
        response_format: 'pcm',
        tone: cfg.tone || 'normal',
      }),
      signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`Caramel-2 TTS failed (${response.status}).`);
    }
    const reader = response.body.getReader();
    let carry = Buffer.alloc(0);
    while (!signal.aborted && !closed) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      const combined = carry.length
        ? Buffer.concat([carry, Buffer.from(value)])
        : Buffer.from(value);
      const evenLen = combined.length - (combined.length % 2);
      if (evenLen > 0) onPcm24k(combined.subarray(0, evenLen));
      carry = combined.subarray(evenLen);
    }
  }

  async function speakConfiguredFallback(text: string, signal: AbortSignal): Promise<void> {
    const result = await voice.speak(account, {
      chatId: options.chatId ?? null,
      text,
      voice: botVoice ?? null,
      signal,
    });
    if (signal.aborted || closed || 'browser' in result) return;
    const wav = stripWavHeaderIfPresent(result.bytes);
    if (wav) {
      onPcm24k(resamplePcm16(wav.pcm, wav.sampleRate, CLIENT_OUTPUT_RATE));
    }
  }

  return {
    backend,
    async speakChunk(text, signal) {
      const cleaned = text.trim();
      if (!cleaned || signal.aborted || closed) return;
      if (backend === 'caramel-pcm') {
        const formatted = formatTextForCaramel(cleaned);
        if (!formatted) return;
        return await speakCaramelPcm(formatted, signal);
      }
      const plain = stripCaramelAnnotations(cleaned);
      if (!plain) return;
      if (backend === 'deepgram-ws') return await speakDeepgramWs(plain, signal);
      if (backend === 'cartesia-ws') return await speakCartesiaWs(plain, signal);
      if (backend === 'elevenlabs-ws') return await speakElevenLabsWs(plain, signal);
      if (backend === 'openai-pcm') return await speakOpenAiPcm(plain, signal);
      return await speakConfiguredFallback(cleaned, signal);
    },
    clear() {
      abortSocket();
    },
    close() {
      closed = true;
      abortSocket();
    },
  };
}
