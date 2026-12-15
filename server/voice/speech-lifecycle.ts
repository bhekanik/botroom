import { GATEWAY } from './speech-adapters.ts';
import { RATES } from './speech-registry.ts';
import type { SpeechKind } from './speech-registry.ts';

export const SPEECH_STAGES = Object.freeze([
  {
    stage: 'input',
    rule: 'Bad input is refused with its own code before any provider is chosen.',
    decidedBy: 'failureAction',
  },
  {
    stage: 'chain',
    rule: 'The account’s default is tried, then its fallback; a self-hosted voice with no fallback ends at the browser voice.',
    decidedBy: 'defaultChain',
  },
  {
    stage: 'admission',
    rule: 'Read-aloud is answered from the cache, joins an identical request already running, is refused at the parallel limit, or starts.',
    decidedBy: 'speakAdmission',
  },
  {
    stage: 'spend hold',
    rule: 'Only a metered provider holds an estimate against the month’s limit, and it holds it before dispatch.',
    decidedBy: 'needsSpendHold',
  },
  {
    stage: 'abort',
    rule: 'An abort ends the whole chain at once; it never falls back and is never turned into a provider error.',
    decidedBy: 'chainStep',
  },
  {
    stage: 'fallback',
    rule: 'A failure the provider side can cover moves to the next provider; every other failure stops with its own code.',
    decidedBy: 'failureAction',
  },
  {
    stage: 'health',
    rule: 'A self-hosted server is offline after a transport failure or a gateway status, and online after any other answer.',
    decidedBy: 'healthAfter',
  },
  {
    stage: 'persistence',
    rule: 'Audio is cached only when the provider call was not aborted, because an aborted call may have left partial audio.',
    decidedBy: 'mayCache',
  },
]);

const SPEAK_PARALLEL = 3;

export const SPEECH_FAILURES = Object.freeze({
  missing_key: 'fallback',
  bad_key: 'fallback',
  no_credit: 'fallback',
  rate_limited: 'fallback',
  provider_error: 'fallback',
  provider_unreachable: 'fallback',
  timeout: 'fallback',
  provider_response: 'fallback',
  cap_reached: 'fallback',
  too_short: 'stop',
  too_large: 'stop',
  busy: 'stop',
  browser_voice: 'stop',
  no_storage: 'stop',
  coming_soon: 'stop',
  voice_error: 'stop',
});

export type SpeechFailureCode = keyof typeof SPEECH_FAILURES;
export type ChainStep = 'abort' | 'next' | 'stop';
export type SpeakAdmission = 'cache' | 'join' | 'busy' | 'start';
export type ServerHealth = 'offline' | 'online';

const failureAction = (code: string) =>
  Object.hasOwn(SPEECH_FAILURES, code) ? SPEECH_FAILURES[code as SpeechFailureCode] : 'stop';

export function chainStep({
  aborted,
  isVoiceError,
  code,
}: {
  aborted: boolean;
  isVoiceError: boolean;
  code: string;
}): ChainStep {
  if (aborted) return 'abort';
  return isVoiceError && failureAction(code) === 'fallback' ? 'next' : 'stop';
}

export function defaultChain(
  kind: SpeechKind,
  { first, second }: { first: string; second: string | null },
  firstSelfHosted: boolean,
): string[] {
  const ids = [first, ...(second ? [second] : [])];
  if (kind === 'tts' && firstSelfHosted && !second) ids.push('browser');
  return ids;
}

export function speakAdmission({
  fresh,
  running,
  speaking,
}: {
  fresh: boolean;
  running: boolean;
  speaking: number;
}): SpeakAdmission {
  if (fresh) return 'cache';
  if (running) return 'join';
  return speaking >= SPEAK_PARALLEL ? 'busy' : 'start';
}

export const needsSpendHold = (providerId: string) => RATES[providerId] !== undefined;

export function healthAfter({
  unreachable = false,
  status = null,
}: {
  unreachable?: boolean;
  status?: number | null;
}): ServerHealth {
  return unreachable || (status !== null && GATEWAY.has(status)) ? 'offline' : 'online';
}

export const mayCache = ({ providerAborted }: { providerAborted: boolean }) => !providerAborted;
