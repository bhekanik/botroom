import { checkBaseUrl, checkReachVia } from '../models/index.ts';
import { CREDENTIALS } from '../vault/index.ts';
import { LIMITS, VoiceError } from './speech-errors.ts';
import {
  ALL_PROVIDERS,
  DEEPGRAM_VOICES,
  LANGUAGES,
  credentialLabel,
  defaultConfig,
  providerSpec,
} from './speech-registry.ts';
import type { ProviderConfig, ProviderSpec, SpeechKind } from './speech-registry.ts';
import type { Voice } from './voice.ts';

export type VoiceSettings = {
  sttProvider: string;
  ttsEngine: string;
  callEngine: string;
  voice: string;
  speed: number;
  autoRead: boolean;
  sttFallback: string | null;
  ttsFallback: string | null;
  callFallback: string | null;
  language: string;
};
type VoiceSettingsRow = {
  account: string;
  sttProvider: string;
  ttsEngine: string;
  callEngine: string | null;
  voice: string;
  speed: number;
  autoRead: number;
  updated: number;
  ttsFallback: string | null;
  sttFallback: string | null;
  callFallback: string | null;
  language: string | null;
};
export type ProviderState = {
  state: 'ready' | 'offline' | 'not-set-up' | 'coming-soon';
  reason: string | null;
};
export const VOICES = DEEPGRAM_VOICES;
const VOICE_ID = /^aura-(2-)?[a-z0-9-]{1,40}$/;
const LANGUAGE = /^(auto|[a-z]{2,3}(-[A-Za-z]{2,8})?)$/;
const DEFAULTS: Readonly<VoiceSettings> = Object.freeze({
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
});

export function settings(voice: Voice, account: string): VoiceSettings {
  const row = voice.db.prepare('SELECT * FROM voice_settings WHERE account=?').get(account) as
    | VoiceSettingsRow
    | undefined;
  if (!row) return { ...DEFAULTS };
  const pick = <Fallback extends string | null>(
    id: string | null,
    kind: SpeechKind,
    fallback: Fallback,
  ): string | Fallback => {
    const spec = providerSpec(id);
    return spec && spec.kind === kind ? (id as string) : fallback;
  };
  return {
    sttProvider: pick(row.sttProvider, 'stt', DEFAULTS.sttProvider),
    ttsEngine: pick(row.ttsEngine, 'tts', DEFAULTS.ttsEngine),
    callEngine: pick(row.callEngine, 'call', DEFAULTS.callEngine),
    voice: row.voice,
    speed: row.speed,
    autoRead: row.autoRead === 1,
    sttFallback: pick(row.sttFallback, 'stt', null),
    ttsFallback: pick(row.ttsFallback, 'tts', null),
    callFallback: pick(row.callFallback, 'call', DEFAULTS.callFallback),
    language:
      typeof row.language === 'string' && LANGUAGE.test(row.language) ? row.language : 'auto',
  };
}

export function botVoice(voice: Voice, account: string, botId: string): string | null {
  const row = voice.db
    .prepare('SELECT voice FROM bot_voices WHERE account=? AND botId=?')
    .get(account, botId) as { voice: string } | undefined;
  return row && VOICE_ID.test(row.voice) ? row.voice : null;
}

export function botVoices(voice: Voice, account: string): Map<string, string> {
  const rows = voice.db
    .prepare('SELECT botId, voice FROM bot_voices WHERE account=?')
    .all(account) as { botId: string; voice: string }[];
  return new Map(
    rows.filter((row) => VOICE_ID.test(row.voice)).map((row) => [row.botId, row.voice]),
  );
}

export function setBotVoice(
  voice: Voice,
  account: string,
  botId: string,
  chosen: string | null,
): { botId: string; voice: string | null } {
  if (chosen === null) {
    voice.db.prepare('DELETE FROM bot_voices WHERE account=? AND botId=?').run(account, botId);
    return { botId, voice: null };
  }
  if (!VOICE_ID.test(chosen))
    throw new VoiceError('Choose a supported voice.', { status: 400, code: 'invalid_voice' });
  voice.db
    .prepare(
      `INSERT INTO bot_voices (account, botId, voice, updated) VALUES (?,?,?,?)
       ON CONFLICT(account, botId) DO UPDATE SET voice=excluded.voice, updated=excluded.updated`,
    )
    .run(account, botId, chosen, voice.now());
  return { botId, voice: chosen };
}

export function save(voice: Voice, account: string, s: VoiceSettings): void {
  voice.db
    .prepare(`INSERT INTO voice_settings (account, sttProvider, ttsEngine, callEngine, voice, speed, autoRead, updated, ttsFallback, sttFallback, callFallback, language) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(account) DO UPDATE SET sttProvider=excluded.sttProvider, ttsEngine=excluded.ttsEngine, callEngine=excluded.callEngine, voice=excluded.voice, speed=excluded.speed, autoRead=excluded.autoRead,
      updated=excluded.updated, ttsFallback=excluded.ttsFallback, sttFallback=excluded.sttFallback, callFallback=excluded.callFallback, language=excluded.language`)
    .run(
      account,
      s.sttProvider,
      s.ttsEngine,
      s.callEngine ?? DEFAULTS.callEngine,
      s.voice,
      s.speed,
      s.autoRead ? 1 : 0,
      voice.now(),
      s.ttsFallback ?? null,
      s.sttFallback ?? null,
      s.callFallback ?? null,
      s.language ?? 'auto',
    );
}

export function providerConfig(voice: Voice, account: string, id: string): ProviderConfig {
  const spec = providerSpec(id);
  if (!spec) return {};
  const row = voice.db
    .prepare('SELECT config FROM voice_provider_config WHERE account=? AND provider=?')
    .get(account, id) as { config: string } | undefined;
  let saved: Record<string, unknown> = {};
  try {
    saved = row ? JSON.parse(row.config) : {};
  } catch {
    saved = {};
  }
  const config = { ...defaultConfig(spec) };
  for (const field of spec.fields)
    if (Object.hasOwn(saved, field.name) && typeof saved[field.name] === 'string')
      config[field.name] = saved[field.name] as string;
  if (id === 'deepgram') config.voice = voice.settings(account).voice;
  return config;
}

export async function saveProvider(
  voice: Voice,
  account: string,
  id: string,
  input: Record<string, unknown>,
  token?: string,
) {
  const spec = providerSpec(id);
  if (!spec || !spec.fields.length) throw new VoiceError('Unknown speech provider.');
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length === 0
  )
    throw new VoiceError('Send some of the provider’s fields.');
  const next = voice.providerConfig(account, id);
  for (const [name, value] of Object.entries(input)) {
    const field = spec.fields.find((candidate) => candidate.name === name);
    if (!field) throw new VoiceError(`${name} isn’t a setting of ${spec.label}.`);
    if (typeof value !== 'string') throw new VoiceError(`${field.label} must be text.`);
    try {
      if (field.type === 'url') next[name] = checkBaseUrl(value, 'speech server');
      else if (field.type === 'ip') next[name] = checkReachVia(value) ?? '';
      else if (field.type === 'select') {
        if (!field.options!.some((option) => option.value === value))
          throw new Error(`Choose one of the listed values for ${field.label.toLowerCase()}.`);
        next[name] = value;
      } else {
        if (!new RegExp(field.pattern!).test(value))
          throw new Error(`That isn’t a valid ${field.label.toLowerCase()}.`);
        next[name] = value;
      }
    } catch (error) {
      throw new VoiceError((error as Error).message);
    }
  }
  if (spec.selfHosted) {
    if (!next.baseUrl) throw new VoiceError('Enter your server’s address first.');
    try {
      checkReachVia(next.reachVia, next.baseUrl);
    } catch (error) {
      throw new VoiceError((error as Error).message);
    }
    if (token !== undefined) voice.checkToken(token);
    const { state, message } = await voice.diagnose(
      { baseUrl: next.baseUrl, reachVia: next.reachVia || null },
      token ?? voice.optionalKey(account, spec),
    );
    if (state !== 'online')
      throw new VoiceError(`${message} Nothing was saved.`, {
        status: 502,
        code: 'provider_unreachable',
      });
    if (token) {
      voice.requireStorage();
      voice.keys.set(account, spec.credential, token);
    }
  }
  if (id === 'deepgram') {
    if ('voice' in input) {
      if (!VOICE_ID.test(next.voice!)) throw new VoiceError('Choose one of the listed voices.');
      voice.save(account, { ...voice.settings(account), voice: next.voice! });
    }
  } else {
    const stored = Object.fromEntries(
      spec.fields
        .filter((field) => next[field.name] !== undefined)
        .map((field) => [field.name, next[field.name]]),
    );
    voice.db
      .prepare(
        'INSERT INTO voice_provider_config VALUES (?,?,?,?) ON CONFLICT(account, provider) DO UPDATE SET config=excluded.config, updated=excluded.updated',
      )
      .run(account, id, JSON.stringify(stored), voice.now());
  }
  voice.health.delete(`${account}\0${id}`);
  voice.forget(account);
  return voice.view(account);
}

export function removeProvider(voice: Voice, account: string, id: string) {
  const spec = providerSpec(id);
  if (!spec || !spec.fields.length) throw new VoiceError('Unknown speech provider.');
  voice.db
    .prepare('DELETE FROM voice_provider_config WHERE account=? AND provider=?')
    .run(account, id);
  if (spec.selfHosted) voice.keys.remove(account, spec.credential);
  voice.health.delete(`${account}\0${id}`);
  voice.forget(account);
  voice.repairDefaults(account);
  return voice.view(account);
}

export function repairDefaults(voice: Voice, account: string): void {
  const s = voice.settings(account);
  const usable = (id: string) => {
    const state = voice.stateOf(account, providerSpec(id)!).state;
    return state === 'ready' || state === 'offline';
  };
  const next = { ...s };
  if (!usable(s.ttsEngine)) next.ttsEngine = DEFAULTS.ttsEngine;
  if (!usable(s.sttProvider)) next.sttProvider = DEFAULTS.sttProvider;
  if (!usable(s.callEngine)) next.callEngine = DEFAULTS.callEngine;
  if (s.ttsFallback && !usable(s.ttsFallback)) next.ttsFallback = null;
  if (s.sttFallback && !usable(s.sttFallback)) next.sttFallback = null;
  if (s.callFallback && !usable(s.callFallback)) next.callFallback = null;
  if (next.ttsFallback === next.ttsEngine) next.ttsFallback = null;
  if (next.sttFallback === next.sttProvider) next.sttFallback = null;
  if (next.callFallback === next.callEngine) next.callFallback = null;
  if (JSON.stringify(next) !== JSON.stringify(s)) voice.save(account, next);
}

export function configure(voice: Voice, account: string, input: Record<string, unknown>) {
  const fields = [
    'sttProvider',
    'ttsEngine',
    'callEngine',
    'voice',
    'speed',
    'autoRead',
    'sttFallback',
    'ttsFallback',
    'callFallback',
    'language',
  ];
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length === 0 ||
    Object.keys(input).some((key) => !fields.includes(key))
  )
    throw new VoiceError(`Send some of {${fields.join(', ')}}.`);
  const next = voice.settings(account);
  const choose = (
    name: string,
    kind: SpeechKind,
    value: unknown,
    nullable: boolean,
  ): string | null => {
    if (nullable && value === null) return null;
    const spec = typeof value === 'string' ? providerSpec(value) : null;
    if (!spec || spec.kind !== kind)
      throw new VoiceError(
        kind === 'tts'
          ? 'Choose a supported read-aloud voice.'
          : kind === 'stt'
            ? 'Choose a supported speech-to-text provider.'
            : 'Choose a supported live call engine.',
      );
    const { state, reason } = voice.stateOf(account, spec);
    if (state === 'not-set-up' && !(name === 'sttProvider' && value === DEFAULTS.sttProvider))
      throw new VoiceError(`${spec.label} isn’t set up yet. ${reason}`, {
        status: 409,
        code: 'missing_key',
      });
    if (state === 'coming-soon')
      throw new VoiceError(`${spec.label} is coming soon.`, { status: 409, code: 'coming_soon' });
    return value as string;
  };
  if ('ttsEngine' in input)
    next.ttsEngine = choose('ttsEngine', 'tts', input.ttsEngine, false) as string;
  if ('sttProvider' in input)
    next.sttProvider = choose('sttProvider', 'stt', input.sttProvider, false) as string;
  if ('callEngine' in input)
    next.callEngine = choose('callEngine', 'call', input.callEngine, false) as string;
  if ('ttsFallback' in input)
    next.ttsFallback = choose('ttsFallback', 'tts', input.ttsFallback, true);
  if ('sttFallback' in input)
    next.sttFallback = choose('sttFallback', 'stt', input.sttFallback, true);
  if ('callFallback' in input)
    next.callFallback = choose('callFallback', 'call', input.callFallback, true);
  if (next.ttsFallback === next.ttsEngine) {
    if ('ttsFallback' in input && !('ttsEngine' in input))
      throw new VoiceError('The fallback has to be a different voice from the default.');
    next.ttsFallback = null;
  }
  if (next.sttFallback === next.sttProvider) {
    if ('sttFallback' in input && !('sttProvider' in input))
      throw new VoiceError('The fallback has to be a different provider from the default.');
    next.sttFallback = null;
  }
  if (next.callFallback === next.callEngine) {
    if ('callFallback' in input && !('callEngine' in input))
      throw new VoiceError('The fallback has to be a different live call engine from the default.');
    next.callFallback = null;
  }
  if ('voice' in input) {
    if (typeof input.voice !== 'string' || !VOICE_ID.test(input.voice))
      throw new VoiceError('Choose one of the listed voices.');
    next.voice = input.voice;
  }
  if ('speed' in input) {
    if (
      typeof input.speed !== 'number' ||
      !Number.isFinite(input.speed) ||
      input.speed < 0.5 ||
      input.speed > 2
    )
      throw new VoiceError('Choose a speed between 0.5× and 2×.');
    next.speed = Math.round(input.speed * 20) / 20;
  }
  if ('autoRead' in input) {
    if (typeof input.autoRead !== 'boolean')
      throw new VoiceError('Automatic read-aloud is on or off.');
    next.autoRead = input.autoRead;
  }
  if ('language' in input) {
    if (typeof input.language !== 'string' || !LANGUAGE.test(input.language))
      throw new VoiceError('Choose auto-detect or a language code like en or zu.');
    next.language = input.language;
  }
  voice.save(account, next);
  return voice.view(account);
}

export function stateOf(voice: Voice, account: string, spec: ProviderSpec): ProviderState {
  if (spec.builtIn) return { state: 'ready', reason: null };
  if (spec.selfHosted) {
    const config = voice.providerConfig(account, spec.id);
    if (!config.baseUrl) return { state: 'not-set-up', reason: 'Enter your server’s address.' };
    const known = voice.health.get(`${account}\0${spec.id}`);
    if (known?.state === 'offline')
      return {
        state: 'offline',
        reason: 'The server isn’t answering. It may be asleep or offline.',
      };
    return { state: 'ready', reason: null };
  }
  const key = voice.keyStatus(account, spec.credential);
  if (!key.connected && !key.usingHouseholdKey)
    return { state: 'not-set-up', reason: `Add your ${credentialLabel(spec.credential)}.` };
  if (!key.readable)
    return {
      state: 'not-set-up',
      reason: key.usingHouseholdKey
        ? 'The household’s shared key can’t be read right now. Add your own.'
        : 'Your saved key can’t be read. Remove it and add it again.',
    };
  return { state: 'ready', reason: null };
}

export function view(voice: Voice, account: string) {
  const s = voice.settings(account);
  const providers = ALL_PROVIDERS.map((spec) => {
    const { state, reason } = voice.stateOf(account, spec);
    const currentDefault =
      spec.kind === 'stt' ? s.sttProvider : spec.kind === 'tts' ? s.ttsEngine : s.callEngine;
    const currentFallback =
      spec.kind === 'stt' ? s.sttFallback : spec.kind === 'tts' ? s.ttsFallback : s.callFallback;
    return {
      id: spec.id,
      kind: spec.kind,
      label: spec.label,
      price: spec.price,
      privacy: spec.privacy,
      ownerOnly: false,
      selfHosted: spec.selfHosted === true,
      deprecation: spec.deprecation ?? null,
      caveat: spec.caveat ?? null,
      languages: spec.languages ?? null,
      credential: spec.credential,
      credentialLabel: spec.credential ? credentialLabel(spec.credential) : null,
      optionalCredential: spec.optionalCredential === true,
      tokenHelp: spec.tokenHelp ?? null,
      builtIn: spec.builtIn === true,
      fields: spec.fields,
      setup: spec.setup,
      state,
      reason,
      config: spec.fields.length ? voice.providerConfig(account, spec.id) : {},
      isDefault: currentDefault === spec.id,
      isFallback: currentFallback === spec.id,
    };
  });
  const keys = Object.fromEntries(
    CREDENTIALS.map((credential) => [credential, voice.keyStatus(account, credential)]),
  );
  const ready = (kind: SpeechKind) => {
    const id = kind === 'stt' ? s.sttProvider : kind === 'tts' ? s.ttsEngine : s.callEngine;
    const p = providers.find((item) => item.id === id)!;
    return {
      provider: id,
      ok: p.state === 'ready' || p.state === 'offline',
      state: p.state,
      reason: p.reason,
    };
  };
  return {
    unknownHolds: voice.holds.unknown(account),
    storage: voice.keys.available,
    premiumAllowed: true,
    ...s,
    voices: VOICES,
    keys,
    providers,
    languages: LANGUAGES,
    ready: { stt: ready('stt'), tts: ready('tts'), call: ready('call') },
    cap: voice.capState(account),
    limits: LIMITS,
  };
}
