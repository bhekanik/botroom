import { createSign } from 'node:crypto';
import { parsePcmSampleRate, pcm16ToWav } from './realtime/protocol.ts';
import { LIMITS, VoiceError, readCapped } from './speech-errors.ts';
import { GOOGLE_LOCALES } from './speech-registry.ts';
import type { ProviderConfig } from './speech-registry.ts';

export const BASES = Object.freeze({
  groq: 'https://api.groq.com/openai/v1',
  deepgram: 'https://api.deepgram.com',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com',
  'google-tts': 'https://texttospeech.googleapis.com',
  'google-oauth': 'https://oauth2.googleapis.com/token',
  elevenlabs: 'https://api.elevenlabs.io',
  cartesia: 'https://api.cartesia.ai',
  xai: 'https://api.x.ai/v1',
  fish: 'https://api.fish.audio',
});
export const CARTESIA_VERSION = '2026-08-14';

export type KnownBase = keyof typeof BASES;
export type CachedToken = { token: string; expires: number };
export type CallInit = Omit<RequestInit, 'headers'> & { headers?: Record<string, string> };
export type SpeechContext = {
  key: string | null;
  keyId: string | null | undefined;
  config: ProviderConfig;
  signal?: AbortSignal | null;
  language: string;
  now: () => number;
  cache?: Map<string, CachedToken>;
  base: { (name: KnownBase): string; (name: string): string | undefined };
  call: (url: string, init: CallInit) => Promise<Response>;
  authorize: (url: string, init: CallInit) => Promise<Response>;
  fail: (response: Response) => Promise<VoiceError>;
};
type AdapterConfig = {
  baseUrl: string;
  voice: string;
  model: string;
  voiceId: string;
  region: string;
  tone: string;
};
export type AdapterContext = Omit<SpeechContext, 'key' | 'config'> & {
  key: string;
  config: AdapterConfig;
};
export type RecordedAudio = { bytes: Buffer<ArrayBuffer>; mime: string; ext: string };
export type SpeechAudio = { bytes: Buffer; type: string };
export type Transcript = { text: string; seconds: number | null };
type KeyCheck = (ctx: AdapterContext) => Promise<Response>;
type TtsAdapter = (ctx: AdapterContext, text: string) => Promise<SpeechAudio>;
type SttAdapter = (ctx: AdapterContext, audio: RecordedAudio) => Promise<Transcript>;
type ServiceAccountFile = {
  type: string;
  client_email: string;
  private_key: string;
  project_id: string;
};
type WhisperSegment = { end?: unknown; no_speech_prob?: unknown } | null;
type WhisperAnswer = { segments?: WhisperSegment[]; duration?: unknown; text?: unknown } | null;
type TokenAnswer = { access_token?: unknown; expires_in?: unknown } | null;
type GeminiBlock = { data?: unknown; mime_type?: unknown } | null;
type GeminiAnswer = { steps?: ({ content?: GeminiBlock[] } | null)[] } | null;
type GoogleTtsAnswer = { audioContent?: unknown } | null;
type Alternatives = { alternatives?: ({ transcript?: unknown } | null)[] } | null;
type DeepgramAnswer = {
  results?: { channels?: Alternatives[] };
  metadata?: { duration?: unknown };
} | null;
type GoogleSttAnswer = {
  results?: Alternatives[];
  metadata?: { totalBilledDuration?: string };
} | null;

const bad = (message: string, code = 'provider_response') =>
  new VoiceError(message, { status: 502, code });
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
const shortLanguage = (language: string) => language.split('-')[0]!;

async function jsonOf(response: Response, what: string): Promise<unknown> {
  try {
    return JSON.parse(
      (await readCapped(response, LIMITS.maxProviderJsonBytes, what)).toString('utf8'),
    );
  } catch (error) {
    throw error instanceof VoiceError ? error : bad(`${what} wasn’t readable.`);
  }
}
async function audioOf(
  response: Response,
  label: string,
  what = 'The audio',
): Promise<SpeechAudio> {
  const type = (response.headers.get('content-type') ?? '').toLowerCase().split(';')[0]!.trim();
  if (!type.startsWith('audio/')) {
    await response.body?.cancel().catch(() => {});
    throw bad(`${label} sent something that isn’t audio.`);
  }
  const bytes = await readCapped(response, LIMITS.maxSpeakBytes, what);
  if (!bytes.length) throw bad(`${label} sent empty audio.`);
  return { bytes, type };
}
function decodeBase64Audio(data: unknown, type: string, label: string): SpeechAudio {
  if (typeof data !== 'string' || !data) throw bad(`${label} sent no audio.`);
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length) throw bad(`${label} sent empty audio.`);
  if (bytes.length > LIMITS.maxSpeakBytes) throw bad('The audio was too large.');
  return { bytes, type };
}
const BASE64_JSON_MAX = Math.ceil((LIMITS.maxSpeakBytes * 4) / 3) + 4096;
async function bigJsonOf(response: Response, what: string): Promise<unknown> {
  try {
    return JSON.parse((await readCapped(response, BASE64_JSON_MAX, what)).toString('utf8'));
  } catch (error) {
    throw error instanceof VoiceError ? error : bad(`${what} wasn’t readable.`);
  }
}

function whisperForm(
  ctx: AdapterContext,
  { bytes, mime, ext }: RecordedAudio,
  model: string,
  extra: Record<string, string> = {},
): FormData {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), `recording.${ext}`);
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (ctx.language !== 'auto') form.append('language', shortLanguage(ctx.language));
  for (const [name, value] of Object.entries(extra)) form.append(name, value);
  return form;
}
async function verboseTranscript(response: Response): Promise<Transcript> {
  const json = (await jsonOf(response, 'The transcript')) as WhisperAnswer;
  const segments = Array.isArray(json?.segments) ? json.segments : [];
  const seconds =
    typeof json?.duration === 'number' && json.duration >= 0
      ? json.duration
      : Math.max(0, ...segments.map((s) => (typeof s?.end === 'number' ? s.end : 0)));
  let text = typeof json?.text === 'string' ? json.text.trim() : '';
  if (
    segments.length &&
    segments.every((s) => typeof s?.no_speech_prob === 'number' && s.no_speech_prob > 0.9)
  )
    text = '';
  return { text, seconds };
}

export function parseServiceAccount(raw: string) {
  let json: ServiceAccountFile;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new VoiceError('Paste the whole service-account JSON file.');
  }
  const ok =
    json &&
    typeof json === 'object' &&
    json.type === 'service_account' &&
    typeof json.client_email === 'string' &&
    typeof json.private_key === 'string' &&
    typeof json.project_id === 'string';
  if (!ok)
    throw new VoiceError(
      'That isn’t a service-account key. In Google Cloud choose Keys, Add key, Create new key, JSON.',
    );
  if (!/^[a-z][a-z0-9-]{4,60}[a-z0-9]$/.test(json.project_id))
    throw new VoiceError('That key has an unexpected project id.');
  return { email: json.client_email, privateKey: json.private_key, projectId: json.project_id };
}
const b64url = (value: string) => Buffer.from(value).toString('base64url');
export async function googleToken(ctx: AdapterContext): Promise<string> {
  ctx.signal?.throwIfAborted();
  const hit = ctx.keyId ? ctx.cache?.get(ctx.keyId) : null;
  if (hit && hit.expires - 60_000 > ctx.now()) return hit.token;
  const account = parseServiceAccount(ctx.key),
    issued = Math.floor(ctx.now() / 1000);
  const claim = b64url(
    JSON.stringify({
      iss: account.email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: ctx.base('google-oauth'),
      iat: issued,
      exp: issued + 3600,
    }),
  );
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${claim}`;
  let signature: string;
  try {
    signature = createSign('RSA-SHA256')
      .update(unsigned)
      .sign(account.privateKey)
      .toString('base64url');
  } catch {
    throw new VoiceError(
      'That service-account key’s private key can’t be read. Create a new JSON key.',
      { status: 424, code: 'bad_key' },
    );
  }
  const response = await ctx.authorize(ctx.base('google-oauth'), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new VoiceError(
      'Google didn’t accept that service-account key. Replace it in Settings → Tools → Voice.',
      { status: 424, code: 'bad_key' },
    );
  }
  const json = (await jsonOf(response, 'Google’s sign-in answer')) as TokenAnswer;
  if (typeof json?.access_token !== 'string') throw bad('Google’s sign-in answer had no token.');
  ctx.signal?.throwIfAborted();
  if (ctx.keyId)
    ctx.cache?.set(ctx.keyId, {
      token: json.access_token,
      expires: ctx.now() + (Number(json.expires_in) || 3600) * 1000,
    });
  return json.access_token;
}
const googleSpeechBase = (ctx: AdapterContext, region: string) =>
  ctx.base('google-stt') ??
  (region === 'global'
    ? 'https://speech.googleapis.com'
    : `https://${region}-speech.googleapis.com`);
const googleLanguage = (language: string) =>
  language === 'auto' ? 'auto' : (GOOGLE_LOCALES[language] ?? language);

export const CHECKS: Readonly<Record<string, KeyCheck>> = {
  groq: (ctx) => ctx.call(`${ctx.base('groq')}/models`, { headers: bearer(ctx.key) }),
  deepgram: (ctx) =>
    ctx.call(`${ctx.base('deepgram')}/v1/projects`, {
      headers: { authorization: `Token ${ctx.key}` },
    }),
  openai: (ctx) => ctx.call(`${ctx.base('openai')}/models`, { headers: bearer(ctx.key) }),
  gemini: (ctx) =>
    ctx.call(`${ctx.base('gemini')}/v1beta/models?pageSize=1`, {
      headers: { 'x-goog-api-key': ctx.key },
    }),
  elevenlabs: (ctx) =>
    ctx.call(`${ctx.base('elevenlabs')}/v1/models`, { headers: { 'xi-api-key': ctx.key } }),
  cartesia: (ctx) =>
    ctx.call(`${ctx.base('cartesia')}/voices?limit=1`, {
      headers: { ...bearer(ctx.key), 'Cartesia-Version': CARTESIA_VERSION },
    }),
  xai: (ctx) => ctx.call(`${ctx.base('xai')}/models`, { headers: bearer(ctx.key) }),
  fish: (ctx) => ctx.call(`${ctx.base('fish')}/model`, { headers: bearer(ctx.key) }),
};

export const TTS: Readonly<Record<string, TtsAdapter>> = {
  async deepgram(ctx, text) {
    const response = await ctx.call(
      `${ctx.base('deepgram')}/v1/speak?model=${encodeURIComponent(ctx.config.voice)}&encoding=mp3`,
      {
        method: 'POST',
        headers: {
          authorization: `Token ${ctx.key}`,
          'content-type': 'application/json',
          accept: 'audio/mpeg',
        },
        body: JSON.stringify({ text }),
      },
    );
    if (!response.ok) throw await ctx.fail(response);
    return audioOf(response, 'Deepgram');
  },
  async 'openai-tts'(ctx, text) {
    const response = await ctx.call(`${ctx.base('openai')}/audio/speech`, {
      method: 'POST',
      headers: { ...bearer(ctx.key), 'content-type': 'application/json' },
      body: JSON.stringify({
        model: ctx.config.model,
        voice: ctx.config.voice,
        input: text,
        response_format: 'mp3',
      }),
    });
    if (!response.ok) throw await ctx.fail(response);
    return audioOf(response, 'OpenAI');
  },
  async 'gemini-tts'(ctx, text) {
    const response = await ctx.call(`${ctx.base('gemini')}/v1beta/interactions`, {
      method: 'POST',
      headers: { 'x-goog-api-key': ctx.key, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: ctx.config.model,
        input: [{ type: 'user_input', content: [{ type: 'text', text }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: ctx.config.voice }] },
      }),
    });
    if (!response.ok) throw await ctx.fail(response);
    const json = (await bigJsonOf(response, 'Gemini’s answer')) as GeminiAnswer;
    const blocks = (Array.isArray(json?.steps) ? json.steps : []).flatMap((step) =>
      Array.isArray(step?.content) ? step.content : [],
    );
    const block = blocks.findLast((item) => item && typeof item.data === 'string');
    const rawMime =
      typeof block?.mime_type === 'string' && block.mime_type.startsWith('audio/')
        ? block.mime_type
        : 'audio/wav';
    const audio = decodeBase64Audio(block?.data, rawMime.split(';')[0]!.trim(), 'Gemini');
    const isRawPcm =
      /^audio\/(?:l16|pcm)\b/i.test(rawMime) ||
      (audio.type === 'audio/wav' && audio.bytes.subarray(0, 4).toString('ascii') !== 'RIFF');
    if (isRawPcm) {
      return {
        bytes: pcm16ToWav(audio.bytes, parsePcmSampleRate(rawMime, 24_000)),
        type: 'audio/wav',
      };
    }
    return audio;
  },
  async 'google-tts'(ctx, text) {
    const languageCode = /^([a-z]{2,3}-[A-Z]{2})-/.exec(ctx.config.voice)?.[1] ?? 'en-US';
    const token = await googleToken(ctx);
    const response = await ctx.call(`${ctx.base('google-tts')}/v1/text:synthesize`, {
      method: 'POST',
      headers: { ...bearer(token), 'content-type': 'application/json' },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode, name: ctx.config.voice },
        audioConfig: { audioEncoding: 'MP3' },
      }),
    });
    if (!response.ok) throw await ctx.fail(response);
    const json = (await bigJsonOf(response, 'Google’s answer')) as GoogleTtsAnswer;
    return decodeBase64Audio(json?.audioContent, 'audio/mpeg', 'Google');
  },
  async elevenlabs(ctx, text) {
    const response = await ctx.call(
      `${ctx.base('elevenlabs')}/v1/text-to-speech/${encodeURIComponent(ctx.config.voiceId)}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': ctx.key,
          'content-type': 'application/json',
          accept: 'audio/mpeg',
        },
        body: JSON.stringify({ text, model_id: ctx.config.model }),
      },
    );
    if (!response.ok) throw await ctx.fail(response);
    return audioOf(response, 'ElevenLabs');
  },
  async cartesia(ctx, text) {
    const response = await ctx.call(`${ctx.base('cartesia')}/tts/bytes`, {
      method: 'POST',
      headers: {
        ...bearer(ctx.key),
        'Cartesia-Version': CARTESIA_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model_id: ctx.config.model,
        transcript: text,
        voice: { id: ctx.config.voiceId },
        output_format: { container: 'mp3', sample_rate: 44100, bit_rate: 128000 },
      }),
    });
    if (!response.ok) throw await ctx.fail(response);
    return audioOf(response, 'Cartesia');
  },
  async kokoro(ctx, text) {
    const response = await ctx.call(`${ctx.config.baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        ...(ctx.key ? bearer(ctx.key) : {}),
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        model: ctx.config.model,
        voice: ctx.config.voice,
        input: text,
        response_format: 'mp3',
      }),
    });
    if (!response.ok) throw await ctx.fail(response);
    return audioOf(response, 'Your speech server');
  },
  async caramel(ctx, text) {
    const response = await ctx.call(`${ctx.config.baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        ...(ctx.key ? bearer(ctx.key) : {}),
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        model: ctx.config.model || 'caramel-2',
        voice: ctx.config.voice || 'caramel-2-female',
        input: text,
        response_format: 'mp3',
        tone: ctx.config.tone || 'normal',
      }),
    });
    if (!response.ok) throw await ctx.fail(response);
    return audioOf(response, 'Caramel-2');
  },
};

export const STT: Readonly<Record<string, SttAdapter>> = {
  async groq(ctx, audio) {
    const response = await ctx.call(`${ctx.base('groq')}/audio/transcriptions`, {
      method: 'POST',
      headers: bearer(ctx.key),
      body: whisperForm(ctx, audio, 'whisper-large-v3-turbo'),
    });
    if (!response.ok) throw await ctx.fail(response);
    return verboseTranscript(response);
  },
  async 'openai-stt'(ctx, audio) {
    const form = new FormData();
    form.append('file', new Blob([audio.bytes], { type: audio.mime }), `recording.${audio.ext}`);
    form.append('model', 'gpt-transcribe');
    if (ctx.language !== 'auto') form.append('languages[]', shortLanguage(ctx.language));
    const response = await ctx.call(`${ctx.base('openai')}/audio/transcriptions`, {
      method: 'POST',
      headers: bearer(ctx.key),
      body: form,
    });
    if (!response.ok) throw await ctx.fail(response);
    const json = (await jsonOf(response, 'The transcript')) as { text?: unknown } | null;
    return { text: typeof json?.text === 'string' ? json.text.trim() : '', seconds: null };
  },
  async 'deepgram-stt'(ctx, audio) {
    const query = new URLSearchParams({ model: ctx.config.model, smart_format: 'true' });
    if (ctx.language === 'auto') query.set('detect_language', 'true');
    else query.set('language', shortLanguage(ctx.language));
    const response = await ctx.call(`${ctx.base('deepgram')}/v1/listen?${query}`, {
      method: 'POST',
      headers: { authorization: `Token ${ctx.key}`, 'content-type': audio.mime },
      body: audio.bytes,
    });
    if (!response.ok) throw await ctx.fail(response);
    const json = (await jsonOf(response, 'The transcript')) as DeepgramAnswer;
    const text = json?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
    const seconds = json?.metadata?.duration;
    return {
      text: typeof text === 'string' ? text.trim() : '',
      seconds: typeof seconds === 'number' && seconds >= 0 ? seconds : null,
    };
  },
  async 'google-stt'(ctx, audio) {
    const { region, model } = ctx.config;
    const project = parseServiceAccount(ctx.key).projectId;
    const token = await googleToken(ctx);
    const response = await ctx.call(
      `${googleSpeechBase(ctx, region)}/v2/projects/${project}/locations/${region}/recognizers/_:recognize`,
      {
        method: 'POST',
        headers: { ...bearer(token), 'content-type': 'application/json' },
        body: JSON.stringify({
          config: { autoDecodingConfig: {}, languageCodes: [googleLanguage(ctx.language)], model },
          content: audio.bytes.toString('base64'),
        }),
      },
    );
    if (!response.ok) throw await ctx.fail(response);
    const json = (await bigJsonOf(response, 'The transcript')) as GoogleSttAnswer;
    const text = (Array.isArray(json?.results) ? json.results : [])
      .map((result) => result?.alternatives?.[0]?.transcript)
      .filter((part) => typeof part === 'string')
      .join(' ')
      .trim();
    const billed = /^(\d+(?:\.\d+)?)s$/.exec(json?.metadata?.totalBilledDuration ?? '');
    return { text, seconds: billed ? Number(billed[1]) : null };
  },
  async 'whisper-local'(ctx, audio) {
    const response = await ctx.call(`${ctx.config.baseUrl}/v1/audio/transcriptions`, {
      method: 'POST',
      headers: ctx.key ? bearer(ctx.key) : {},
      body: whisperForm(ctx, audio, ctx.config.model),
    });
    if (!response.ok) throw await ctx.fail(response);
    return verboseTranscript(response);
  },
};

export const GATEWAY = new Set([502, 503, 504]);
