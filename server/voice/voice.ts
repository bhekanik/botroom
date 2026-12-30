import type { DatabaseSync } from 'node:sqlite';
import type { ConnectionOptions } from 'node:tls';
import { PersonalSpendHolds } from '../spend/index.ts';
import type { CostBudgets, Costs } from '../spend/index.ts';
import { Credentials } from '../vault/index.ts';
import type { ProviderKeys } from '../vault/index.ts';
import type { CachedToken, SpeechAudio } from './speech-adapters.ts';
import { LIMITS, VoiceError } from './speech-errors.ts';
import type { ProviderSpec } from './speech-registry.ts';
import { SpeechRequest } from './speech-request.ts';
import type { HealthEntry, Transport } from './provider-calls.ts';
import type { CachedAudio } from './read-aloud.ts';
import * as dictation from './dictation.ts';
import * as providerCalls from './provider-calls.ts';
import * as readAloud from './read-aloud.ts';
import * as speechSpend from './speech-spend.ts';
import * as voiceKeys from './voice-keys.ts';
import * as voiceSettings from './voice-settings.ts';
import {
  NarrationCache,
  prepareSpokenNarration,
  type AccountNarrationResolver,
  type PreparedNarration,
} from './narration.ts';

export { VoiceError, LIMITS };
export { VOICES } from './voice-settings.ts';
export type { BrowserVoice } from './provider-calls.ts';
export type { KeyStatusView } from './voice-keys.ts';
export type { ProviderState, VoiceSettings } from './voice-settings.ts';
export type { SpeakInput } from './read-aloud.ts';
export type { TranscribeInput } from './dictation.ts';
export type { AccountNarrationResolver, PreparedNarration } from './narration.ts';

export type PrepareNarrationInput = {
  text: string;
  mode?: 'full' | 'block';
  botId?: string | null;
  chatId?: string | null;
  signal?: AbortSignal | null;
};

export type VoiceOptions = {
  db: DatabaseSync;
  keys: ProviderKeys;
  credentials?: Credentials;
  costs?: Costs | null;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  endpoints?: Record<string, string>;
  timeoutMs?: number;
  report?: (message: string) => void;
  budgets?: CostBudgets | null;
  periodStart?: () => number;
  tls?: ConnectionOptions;
  healthTtlMs?: number;
  probeTimeoutMs?: number;
  connectTimeoutMs?: number;
  narrationResolver?: AccountNarrationResolver | null;
};

type Rest<Job> = Job extends (voice: Voice, ...rest: infer Parameters) => unknown
  ? Parameters
  : never;

export class Voice {
  declare db: DatabaseSync;
  declare keys: ProviderKeys;
  declare credentials: Credentials;
  declare costs: Costs | null | undefined;
  declare fetchImpl: typeof globalThis.fetch;
  declare now: () => number;
  declare timeoutMs: number;
  declare report: (message: string) => void;
  declare budgets: CostBudgets | null;
  declare periodStart: () => number;
  declare tls: ConnectionOptions;
  declare healthTtlMs: number;
  declare probeTimeoutMs: number;
  declare connectTimeoutMs: number;
  declare holds: PersonalSpendHolds;
  declare reserved: PersonalSpendHolds['reserved'];
  declare endpoints: Record<string, string>;
  declare transcribing: Set<string>;
  declare cache: Map<string, CachedAudio>;
  declare cacheBytes: number;
  declare inflight: Map<string, SpeechRequest<SpeechAudio>>;
  declare speaking: Map<string, number>;
  declare transports: Map<string, Transport>;
  declare health: Map<string, HealthEntry>;
  declare tokens: Map<string, CachedToken>;
  declare narrationCache: NarrationCache;
  declare narrationResolver: AccountNarrationResolver | null;
  constructor({
    db,
    keys,
    credentials = new Credentials({ db, keys }),
    costs,
    fetch: fetchImpl = (...args) => globalThis.fetch(...args),
    now = Date.now,
    endpoints = {},
    timeoutMs = 60_000,
    report = () => {},
    budgets = null,
    periodStart = () => 0,
    tls = {},
    healthTtlMs = 30_000,
    probeTimeoutMs = 2_000,
    connectTimeoutMs = 2_000,
    narrationResolver = null,
  }: VoiceOptions) {
    Object.assign(this, {
      db,
      keys,
      credentials,
      costs,
      fetchImpl,
      now,
      timeoutMs,
      report,
      budgets,
      periodStart,
      tls,
      healthTtlMs,
      probeTimeoutMs,
      connectTimeoutMs,
    });
    this.holds = new PersonalSpendHolds({ now });
    this.reserved = this.holds.reserved;
    budgets?.track(
      'speech',
      (account) => this.reserved.get(account) ?? 0,
      (account) => this.holds.unknown(account),
    );
    this.endpoints = { ...endpoints };
    db.exec(`CREATE TABLE IF NOT EXISTS voice_settings (
      account TEXT PRIMARY KEY, sttProvider TEXT NOT NULL, ttsEngine TEXT NOT NULL, voice TEXT NOT NULL, speed REAL NOT NULL, autoRead INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS voice_provider_config (account TEXT NOT NULL, provider TEXT NOT NULL, config TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(account, provider));
      CREATE TABLE IF NOT EXISTS bot_voices (account TEXT NOT NULL, botId TEXT NOT NULL, voice TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(account, botId));`);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bots'").get()) {
      db.exec(
        'CREATE TRIGGER IF NOT EXISTS bot_voices_delete AFTER DELETE ON bots BEGIN DELETE FROM bot_voices WHERE botId=OLD.id; END;',
      );
    }
    const have = new Set(
      db
        .prepare('PRAGMA table_info(voice_settings)')
        .all()
        .map((column) => column.name),
    );
    for (const [column, type] of [
      ['ttsFallback', 'TEXT'],
      ['sttFallback', 'TEXT'],
      ['language', 'TEXT'],
      ['callEngine', 'TEXT'],
      ['callFallback', 'TEXT'],
    ] as const)
      if (!have.has(column)) db.exec(`ALTER TABLE voice_settings ADD COLUMN ${column} ${type}`);
    this.transcribing = new Set();
    this.cache = new Map();
    this.cacheBytes = 0;
    this.inflight = new Map();
    this.speaking = new Map();
    this.transports = new Map();
    this.health = new Map();
    this.tokens = new Map();
    this.narrationCache = new NarrationCache(now);
    this.narrationResolver = narrationResolver;
  }

  setNarrationResolver(resolver: AccountNarrationResolver | null) {
    this.narrationResolver = resolver;
  }

  async prepareNarration(
    account: string,
    { text, mode = 'full', botId = null, chatId = null, signal }: PrepareNarrationInput,
  ): Promise<PreparedNarration> {
    signal?.throwIfAborted();
    if (typeof text !== 'string' || !text.trim()) {
      return { text: '', segments: [], mode: 'passthrough', cached: false, specialBlocks: 0 };
    }
    const activeTts = this.chain(account, 'tts', null)[0];
    const target = activeTts === 'caramel' ? 'caramel' : 'default';
    const cacheKey = this.narrationCache.key(account, mode, text, target);
    const cached = this.narrationCache.get(cacheKey);
    if (cached) return cached;
    const adapt = this.narrationResolver?.({ account, chatId, botId }) ?? null;
    const prepared = await prepareSpokenNarration(text, {
      adapt,
      signal,
      timeoutMs: mode === 'block' ? 2_500 : 8_000,
      target,
    });
    if (prepared.mode === 'llm' || prepared.mode === 'passthrough') {
      const { cached: _cached, ...value } = prepared;
      this.narrationCache.set(cacheKey, value);
    }
    return prepared;
  }

  settings(...args: Rest<typeof voiceSettings.settings>) {
    return voiceSettings.settings(this, ...args);
  }
  save(...args: Rest<typeof voiceSettings.save>) {
    return voiceSettings.save(this, ...args);
  }
  botVoice(...args: Rest<typeof voiceSettings.botVoice>) {
    return voiceSettings.botVoice(this, ...args);
  }
  botVoices(...args: Rest<typeof voiceSettings.botVoices>) {
    return voiceSettings.botVoices(this, ...args);
  }
  setBotVoice(...args: Rest<typeof voiceSettings.setBotVoice>) {
    return voiceSettings.setBotVoice(this, ...args);
  }
  providerConfig(...args: Rest<typeof voiceSettings.providerConfig>) {
    return voiceSettings.providerConfig(this, ...args);
  }
  saveProvider(...args: Rest<typeof voiceSettings.saveProvider>) {
    return voiceSettings.saveProvider(this, ...args);
  }
  removeProvider(...args: Rest<typeof voiceSettings.removeProvider>) {
    return voiceSettings.removeProvider(this, ...args);
  }
  repairDefaults(...args: Rest<typeof voiceSettings.repairDefaults>) {
    return voiceSettings.repairDefaults(this, ...args);
  }
  configure(...args: Rest<typeof voiceSettings.configure>) {
    return voiceSettings.configure(this, ...args);
  }
  stateOf(...args: Rest<typeof voiceSettings.stateOf>) {
    return voiceSettings.stateOf(this, ...args);
  }
  view(...args: Rest<typeof voiceSettings.view>) {
    return voiceSettings.view(this, ...args);
  }

  keyStatus(...args: Rest<typeof voiceKeys.keyStatus>) {
    return voiceKeys.keyStatus(this, ...args);
  }
  optionalKey(...args: Rest<typeof voiceKeys.optionalKey>) {
    return voiceKeys.optionalKey(this, ...args);
  }
  requireStorage(...args: Rest<typeof voiceKeys.requireStorage>) {
    return voiceKeys.requireStorage(this, ...args);
  }
  checkToken(...args: Rest<typeof voiceKeys.checkToken>) {
    return voiceKeys.checkToken(this, ...args);
  }
  checkKey(...args: Rest<typeof voiceKeys.checkKey>) {
    return voiceKeys.checkKey(this, ...args);
  }
  credentialOwner(...args: Rest<typeof voiceKeys.credentialOwner>) {
    return voiceKeys.credentialOwner(this, ...args);
  }
  addKey(...args: Rest<typeof voiceKeys.addKey>) {
    return voiceKeys.addKey(this, ...args);
  }
  removeKey(...args: Rest<typeof voiceKeys.removeKey>) {
    return voiceKeys.removeKey(this, ...args);
  }
  forget(...args: Rest<typeof voiceKeys.forget>) {
    return voiceKeys.forget(this, ...args);
  }
  hasKeys(...args: Rest<typeof voiceKeys.hasKeys>) {
    return voiceKeys.hasKeys(this, ...args);
  }

  capState(...args: Rest<typeof speechSpend.capState>) {
    return speechSpend.capState(this, ...args);
  }
  reserve(...args: Rest<typeof speechSpend.reserve>) {
    return speechSpend.reserve(this, ...args);
  }
  record(...args: Rest<typeof speechSpend.record>) {
    return speechSpend.record(this, ...args);
  }
  reserveFor(...args: Rest<typeof speechSpend.reserveFor>) {
    return speechSpend.reserveFor(this, ...args);
  }

  transport(...args: Rest<typeof providerCalls.transport>) {
    return providerCalls.transport(this, ...args);
  }
  diagnose(...args: Rest<typeof providerCalls.diagnose>) {
    return providerCalls.diagnose(this, ...args);
  }
  reachable(...args: Rest<typeof providerCalls.reachable>) {
    return providerCalls.reachable(this, ...args);
  }
  probe(...args: Rest<typeof providerCalls.probe>) {
    return providerCalls.probe(this, ...args);
  }
  mark(...args: Rest<typeof providerCalls.mark>) {
    return providerCalls.mark(this, ...args);
  }
  context(...args: Rest<typeof providerCalls.context>) {
    return providerCalls.context(this, ...args);
  }
  failure(...args: Rest<typeof providerCalls.failure>) {
    return providerCalls.failure(this, ...args);
  }
  selfHostedProblem(...args: Rest<typeof providerCalls.selfHostedProblem>) {
    return providerCalls.selfHostedProblem(this, ...args);
  }
  unreachable(...args: Rest<typeof providerCalls.unreachable>) {
    return providerCalls.unreachable(this, ...args);
  }
  prepare(...args: Rest<typeof providerCalls.prepare>) {
    return providerCalls.prepare(this, ...args);
  }
  chain(...args: Rest<typeof providerCalls.chain>) {
    return providerCalls.chain(this, ...args);
  }
  runChain<Result>(
    ids: string[],
    attempt: (spec: ProviderSpec, signal?: AbortSignal | null) => Promise<Result>,
    signal?: AbortSignal | null,
    fallbackAfterMs?: number,
  ) {
    return providerCalls.runChain(this, ids, attempt, signal, fallbackAfterMs);
  }

  transcribe(...args: Rest<typeof dictation.transcribe>) {
    return dictation.transcribe(this, ...args);
  }
  transcribeWith(...args: Rest<typeof dictation.transcribeWith>) {
    return dictation.transcribeWith(this, ...args);
  }

  speak(...args: Rest<typeof readAloud.speak>) {
    return readAloud.speak(this, ...args);
  }
  speakWith(...args: Rest<typeof readAloud.speakWith>) {
    return readAloud.speakWith(this, ...args);
  }
  synthesize(...args: Rest<typeof readAloud.synthesize>) {
    return readAloud.synthesize(this, ...args);
  }
}
