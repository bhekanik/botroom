import { createHash } from 'node:crypto';
import type { CostMeta, SpendHoldHandle } from '../spend/index.ts';
import { viaMeta } from '../vault/index.ts';
import { formatTextForCaramel, stripCaramelAnnotations } from './caramel-text.ts';
import { TTS } from './speech-adapters.ts';
import type { SpeechAudio } from './speech-adapters.ts';
import { LIMITS, VoiceError } from './speech-errors.ts';
import { healthAfter, mayCache, needsSpendHold, speakAdmission } from './speech-lifecycle.ts';
import { ttsMicros } from './speech-registry.ts';
import type { ProviderSpec } from './speech-registry.ts';
import { SpeechRequest } from './speech-request.ts';
import type { Prepared } from './provider-calls.ts';
import type { SpeechCostEvent, UsageTarget } from './speech-spend.ts';
import type { Voice } from './voice.ts';

export type CachedAudio = SpeechAudio & { account: string; at: number };
export type SpeakInput = UsageTarget & {
  text: string;
  provider?: string | null;
  voice?: string | null;
  signal?: AbortSignal | null;
  fallbackAfterMs?: number;
};
const CACHE_BYTES = 24 * 1024 * 1024,
  CACHE_MS = 30 * 60_000;

export async function speak(
  voice: Voice,
  account: string,
  {
    text,
    botId = null,
    chatId = null,
    provider = null,
    voice: chosenVoice = null,
    signal,
    fallbackAfterMs,
  }: SpeakInput,
) {
  signal?.throwIfAborted();
  if (typeof text !== 'string' || !text.trim()) throw new VoiceError('There is nothing to read.');
  if (text.length > LIMITS.maxSpeakChars)
    throw new VoiceError(`Read at most ${LIMITS.maxSpeakChars} characters at a time.`, {
      status: 413,
    });
  const ids = voice.chain(account, 'tts', provider);
  if (ids[0] === 'browser')
    throw new VoiceError(
      'Your read-aloud voice is the browser’s own. Nothing is read by the server.',
      { status: 409, code: 'browser_voice' },
    );
  return voice.runChain(
    ids,
    (spec, attemptSignal) =>
      voice.speakWith(account, spec, text, {
        botId,
        chatId,
        voice: chosenVoice,
        signal: attemptSignal,
      }),
    signal,
    fallbackAfterMs,
  );
}

export async function speakWith(
  voice: Voice,
  account: string,
  spec: ProviderSpec,
  text: string,
  {
    botId,
    chatId,
    voice: chosenVoice = null,
    signal,
  }: UsageTarget & { voice?: string | null; signal?: AbortSignal | null },
) {
  const prepared = voice.prepare(account, spec);
  const overrideVoice = chosenVoice ?? (botId ? voice.botVoice(account, botId) : null);
  const voiceField = spec.fields.find((field) => field.name === 'voice');
  const voiceAllowed =
    spec.id === 'deepgram' ||
    (voiceField?.type === 'select'
      ? voiceField.options?.some((option) => option.value === overrideVoice) === true
      : typeof prepared.config.voice === 'string');
  if (overrideVoice && voiceAllowed) {
    prepared.config = { ...prepared.config, voice: overrideVoice };
  }
  const spokenText =
    spec.id === 'caramel' ? formatTextForCaramel(text) : stripCaramelAnnotations(text);
  if (!spokenText) throw new VoiceError('There is nothing to read.');
  signal?.throwIfAborted();
  const hash = createHash('sha256')
    .update(JSON.stringify([account, spec.id, prepared.keyId, prepared.config, spokenText]))
    .digest('hex');
  const hit = voice.cache.get(hash),
    fresh = hit !== undefined && voice.now() - hit.at < CACHE_MS;
  if (hit && !fresh) {
    voice.cacheBytes -= hit.bytes.length;
    voice.cache.delete(hash);
  }
  const running = voice.inflight.get(hash);
  const admission = speakAdmission({
    fresh,
    running: running !== undefined,
    speaking: voice.speaking.get(account) ?? 0,
  });
  if (admission === 'cache') {
    voice.cache.delete(hash);
    voice.cache.set(hash, hit!);
    return { bytes: hit!.bytes, type: hit!.type, provider: spec.id, cached: true };
  }
  if (admission === 'join')
    return { ...(await running!.subscribe(signal)), provider: spec.id, cached: true };
  if (admission === 'busy')
    throw new VoiceError('Too many voices are being made at once. Try again in a moment.', {
      status: 429,
      code: 'busy',
    });
  const estimate = ttsMicros(spec.id, prepared.config, spokenText.length);
  const hold = needsSpendHold(spec.id)
    ? voice.reserveFor(account, prepared.via, estimate, spec.id)
    : null;
  voice.speaking.set(account, (voice.speaking.get(account) ?? 0) + 1);
  const retire = () => {
    if (voice.inflight.get(hash) === request) voice.inflight.delete(hash);
  };
  const request = new SpeechRequest<SpeechAudio>(async (providerSignal) => {
    try {
      const audio = await voice.synthesize(
        account,
        spec,
        prepared,
        spokenText,
        { botId, chatId },
        hold,
        providerSignal,
      );
      if (mayCache({ providerAborted: providerSignal.aborted })) {
        voice.cache.set(hash, { account, at: voice.now(), ...audio });
        voice.cacheBytes += audio.bytes.length;
        for (const [old, value] of voice.cache) {
          if (voice.cacheBytes <= CACHE_BYTES) break;
          voice.cacheBytes -= value.bytes.length;
          voice.cache.delete(old);
        }
      }
      return audio;
    } finally {
      hold?.finish();
      retire();
      const left = (voice.speaking.get(account) ?? 1) - 1;
      if (left > 0) voice.speaking.set(account, left);
      else voice.speaking.delete(account);
    }
  }, retire);
  voice.inflight.set(hash, request);
  return { ...(await request.subscribe(signal)), provider: spec.id, cached: false };
}

export async function synthesize(
  voice: Voice,
  account: string,
  spec: ProviderSpec,
  prepared: Prepared,
  text: string,
  { botId, chatId }: UsageTarget,
  hold: SpendHoldHandle | null,
  signal?: AbortSignal | null,
): Promise<SpeechAudio> {
  let audio: SpeechAudio;
  try {
    audio = await TTS[spec.id]!(voice.context(account, spec, prepared, hold, signal), text);
  } catch (error) {
    signal?.throwIfAborted();
    throw voice.unreachable(spec, error, prepared.config);
  }
  if (spec.selfHosted) voice.mark(account, spec, healthAfter({}));
  const paid = needsSpendHold(spec.id);
  const event: SpeechCostEvent = {
    account,
    botId,
    chatId,
    kind: 'speech_synthesis',
    resource: `${spec.id}/${prepared.config.voice ?? prepared.config.voiceId ?? spec.id}`,
    quantity: { characters: text.length },
    amountMicros: ttsMicros(spec.id, prepared.config, text.length),
    meta: {
      provider: spec.id,
      ...(paid ? { estimated: true } : { free: true }),
      ...viaMeta(prepared.via),
    } as CostMeta,
  };
  if (hold) hold.finish({ complete: true, record: () => voice.record(event) });
  else voice.record(event);
  return audio;
}
