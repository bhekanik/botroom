import { FISH_REALTIME_VOICE_DEFAULT, FISH_VOICE_DEFAULT } from '../speech-fields.ts';
import { providerSpec } from '../speech-registry.ts';
import type { Voice } from '../voice.ts';

export type ConcreteCallEngine =
  | 'openai-live'
  | 'gemini-live'
  | 'grok-voice'
  | 'fish-realtime'
  | 'fish-live'
  | 'call-cascade';

export type ResolvedCallEngine = {
  engine: ConcreteCallEngine;
  model: string;
  voice: string;
  apiKey: string | null;
  config: Record<string, string>;
  language: string;
};

const AUTO_ORDER: readonly ConcreteCallEngine[] = [
  'openai-live',
  'gemini-live',
  'grok-voice',
  'fish-realtime',
  'fish-live',
  'call-cascade',
];

const DEFAULTS: Record<ConcreteCallEngine, { model: string; voice: string }> = {
  'openai-live': { model: 'gpt-realtime-2.1', voice: 'marin' },
  'gemini-live': { model: 'gemini-3.8-live', voice: 'Puck' },
  'grok-voice': { model: 'grok-voice-latest', voice: 'eve' },
  'fish-realtime': { model: 'realtime-1-mini', voice: FISH_REALTIME_VOICE_DEFAULT },
  'fish-live': { model: 'live-3', voice: FISH_VOICE_DEFAULT },
  'call-cascade': { model: 'streaming-cascade', voice: 'aura-2-thalia-en' },
};

function readCredentialKey(voice: Voice, account: string, credential: string): string | null {
  try {
    const held = voice.credentials.forAccount(account, credential);
    return held.credential?.get() ?? null;
  } catch {
    return null;
  }
}

export function resolveCallEngineChain(
  voice: Voice,
  account: string,
  requestedEngine?: string | null,
): ResolvedCallEngine[] {
  const s = voice.settings(account);
  const requested =
    requestedEngine && requestedEngine.trim() ? requestedEngine.trim() : s.callEngine;
  const candidates: string[] = [];

  if (requested === 'call-auto') {
    candidates.push(...AUTO_ORDER);
  } else if (requested !== 'call-classic') {
    candidates.push(requested);
    if (s.callFallback && s.callFallback !== requested && s.callFallback !== 'call-classic') {
      if (s.callFallback === 'call-auto') candidates.push(...AUTO_ORDER);
      else candidates.push(s.callFallback);
    }
    if (!candidates.includes('call-cascade')) candidates.push('call-cascade');
  }

  const seen = new Set<string>();
  const resolved: ResolvedCallEngine[] = [];

  for (const id of candidates) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (
      id !== 'openai-live' &&
      id !== 'gemini-live' &&
      id !== 'grok-voice' &&
      id !== 'fish-realtime' &&
      id !== 'fish-live' &&
      id !== 'call-cascade'
    ) {
      continue;
    }
    const spec = providerSpec(id);
    if (!spec) continue;
    const config = voice.providerConfig(account, id);
    if (spec.credential) {
      const apiKey = readCredentialKey(voice, account, spec.credential);
      if (!apiKey) continue;
      resolved.push({
        engine: id,
        model: config.model || DEFAULTS[id].model,
        voice: config.voice || DEFAULTS[id].voice,
        apiKey,
        config,
        language: s.language,
      });
    } else {
      resolved.push({
        engine: 'call-cascade',
        model: 'streaming-cascade',
        voice: s.voice || DEFAULTS['call-cascade'].voice,
        apiKey: null,
        config,
        language: s.language,
      });
    }
  }

  return resolved;
}

export function readSpeechCredential(
  voice: Voice,
  account: string,
  credential: string,
): string | null {
  return readCredentialKey(voice, account, credential);
}
