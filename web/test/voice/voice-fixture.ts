import type { Voice } from '../../../contracts/generated/client.generated.mjs';

export function voiceView(extra: Partial<Voice> = {}): Voice {
  return {
    storage: true,
    premiumAllowed: false,
    sttProvider: 'groq',
    ttsEngine: 'browser',
    callEngine: 'call-auto',
    voice: 'aura-2-thalia-en',
    speed: 1,
    autoRead: false,
    sttFallback: null,
    ttsFallback: null,
    callFallback: 'call-cascade',
    language: 'auto',
    voices: [],
    languages: [],
    providers: [],
    keys: {},
    limits: { maxRecordingSeconds: 120, maxSpeakChars: 2000 },
    ready: {
      stt: { provider: 'groq', ok: true, state: 'ready', reason: null },
      tts: { provider: 'browser', ok: true, state: 'ready', reason: null },
      call: { provider: 'call-auto', ok: true, state: 'ready', reason: null },
    },
    cap: { capMicros: null, spentMicros: 0, state: 'ok' },
    ...extra,
  };
}
