import type { CostMeta } from '../spend/index.ts';
import { viaMeta } from '../vault/index.ts';
import { STT } from './speech-adapters.ts';
import { LIMITS, VoiceError } from './speech-errors.ts';
import { healthAfter, needsSpendHold } from './speech-lifecycle.ts';
import { RATES, sttMicros } from './speech-registry.ts';
import type { ProviderSpec } from './speech-registry.ts';
import type { SpeechCostEvent, UsageTarget } from './speech-spend.ts';
import type { Voice } from './voice.ts';

export type TranscribeInput = UsageTarget & {
  bytes: Buffer<ArrayBuffer>;
  type?: string | null;
  provider?: string | null;
  signal?: AbortSignal | null;
};
const AUDIO_TYPES: Readonly<Record<string, string>> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};
const secondsFromBytes = (bytes: number) => Math.min(LIMITS.maxRecordingSeconds, bytes / 2000);

export async function transcribe(
  voice: Voice,
  account: string,
  { bytes, type, botId = null, chatId = null, provider = null, signal }: TranscribeInput,
) {
  signal?.throwIfAborted();
  const mime = String(type ?? '')
    .split(';')[0]!
    .trim()
    .toLowerCase();
  if (!Object.hasOwn(AUDIO_TYPES, mime))
    throw new VoiceError('Record in a supported audio format (WebM, Ogg, MP4, MP3 or WAV).', {
      status: 415,
    });
  if (bytes.length < LIMITS.minAudioBytes)
    throw new VoiceError('That recording was too short to hear anything.', { code: 'too_short' });
  if (bytes.length > LIMITS.maxAudioBytes)
    throw new VoiceError('That recording is too long. Keep it under two minutes.', {
      status: 413,
      code: 'too_large',
    });
  const ids = voice.chain(account, 'stt', provider);
  if (voice.transcribing.has(account))
    throw new VoiceError('Another recording is still being transcribed.', {
      status: 429,
      code: 'busy',
    });
  voice.transcribing.add(account);
  try {
    const out = await voice.runChain(
      ids,
      (spec) => voice.transcribeWith(account, spec, { bytes, mime, botId, chatId, signal }),
      signal,
    );
    return out;
  } finally {
    voice.transcribing.delete(account);
  }
}

export async function transcribeWith(
  voice: Voice,
  account: string,
  spec: ProviderSpec,
  {
    bytes,
    mime,
    botId,
    chatId,
    signal,
  }: UsageTarget & { bytes: Buffer<ArrayBuffer>; mime: string; signal?: AbortSignal | null },
) {
  const prepared = voice.prepare(account, spec);
  signal?.throwIfAborted();
  const rate = RATES[spec.id],
    paid = needsSpendHold(spec.id);
  const hold = paid
    ? voice.reserveFor(
        account,
        prepared.via,
        sttMicros(
          spec.id,
          Math.max((rate as { minSeconds: number }).minSeconds, secondsFromBytes(bytes.length)),
        ),
        spec.id,
      )
    : null;
  try {
    const ctx = voice.context(account, spec, prepared, hold, signal);
    const result = await STT[spec.id]!(ctx, { bytes, mime, ext: AUDIO_TYPES[mime]! });
    if (spec.selfHosted) voice.mark(account, spec, healthAfter({}));
    const estimated = result.seconds === null;
    const seconds = estimated ? secondsFromBytes(bytes.length) : result.seconds!;
    const event: SpeechCostEvent = {
      account,
      botId,
      chatId,
      kind: 'transcription',
      resource: `${spec.id}/${spec.id === 'groq' ? 'whisper-large-v3-turbo' : (prepared.config.model ?? spec.id)}`,
      quantity: { seconds },
      amountMicros: sttMicros(spec.id, seconds),
      meta: {
        provider: spec.id,
        estimated: paid,
        ...(estimated ? { durationEstimated: true } : {}),
        ...(paid ? {} : { free: true }),
        ...viaMeta(prepared.via),
      } as CostMeta,
    };
    if (hold) hold.finish({ complete: true, record: () => voice.record(event) });
    else voice.record(event);
    return {
      text: result.text.slice(0, LIMITS.maxTranscriptChars),
      seconds: Math.round(seconds * 10) / 10,
      provider: spec.id,
      cap: voice.capState(account).state,
    };
  } catch (error) {
    signal?.throwIfAborted();
    throw voice.unreachable(spec, error, prepared.config);
  } finally {
    hold?.finish();
  }
}
