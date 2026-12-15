import { z } from './schema.ts';
import { UnknownSpendHold } from './spend-holds.ts';
import type {
  BrowserVoice as BrowserVoiceValue,
  Voice as VoiceValue,
  VoicePrepared as VoicePreparedValue,
  VoiceTranscript,
} from '../generated/api-types.generated.ts';

const Option = z.looseObject({ value: z.string(), label: z.string() });
const Field = z.looseObject({
  name: z.string(),
  label: z.string(),
  type: z.string(),
  options: z.array(Option).optional(),
  default: z.string().optional(),
  help: z.string().optional(),
  required: z.boolean().optional(),
});
const KeyStatus = z.looseObject({
  connected: z.boolean(),
  readable: z.boolean(),
  last4: z.string().nullable(),
  usingHouseholdKey: z.boolean().optional(),
  householdCanUse: z.boolean().optional(),
});
const Provider = z.looseObject({
  id: z.string(),
  kind: z.string(),
  label: z.string(),
  price: z.string(),
  privacy: z.looseObject({ status: z.string(), note: z.string() }),
  ownerOnly: z.boolean(),
  selfHosted: z.boolean(),
  builtIn: z.boolean(),
  optionalCredential: z.boolean(),
  deprecation: z.string().nullable(),
  caveat: z.string().nullable(),
  languages: z.string().nullable(),
  credential: z.string().nullable(),
  credentialLabel: z.string().nullable(),
  tokenHelp: z.string().nullable(),
  fields: z.array(Field),
  setup: z.looseObject({
    steps: z.array(z.string()),
    cost: z.string(),
    keysUrl: z.string().optional(),
    linkLabel: z.string().optional(),
  }),
  state: z.string(),
  reason: z.string().nullable(),
  config: z.record(z.string(), z.string()),
  isDefault: z.boolean(),
  isFallback: z.boolean(),
});
const Ready = z.looseObject({
  provider: z.string(),
  ok: z.boolean(),
  state: z.string(),
  reason: z.string().nullable(),
});

export const Voice = z.looseObject({
  storage: z.boolean(),
  premiumAllowed: z.boolean(),
  sttProvider: z.string(),
  ttsEngine: z.string(),
  callEngine: z.string(),
  sttFallback: z.string().nullable(),
  ttsFallback: z.string().nullable(),
  callFallback: z.string().nullable(),
  language: z.string(),
  voice: z.string(),
  speed: z.number(),
  autoRead: z.boolean(),
  voices: z.array(z.looseObject({ id: z.string(), label: z.string() })),
  languages: z.array(Option),
  providers: z.array(Provider),
  keys: z.record(z.string(), KeyStatus),
  ready: z.looseObject({ stt: Ready, tts: Ready, call: Ready }),
  limits: z.looseObject({ maxRecordingSeconds: z.number(), maxSpeakChars: z.number() }),
  cap: z.looseObject({
    capMicros: z.number().nullable(),
    spentMicros: z.number(),
    state: z.string(),
  }),
  unknownHolds: z.array(UnknownSpendHold).optional(),
});
export const Transcript = z.looseObject({
  text: z.string(),
  seconds: z.number(),
  provider: z.string(),
  cap: z.string(),
});
export const BrowserVoice = z.looseObject({
  browser: z.literal(true),
  reason: z.string().nullable(),
});
export const VoicePreparedSegment = z.looseObject({
  id: z.string(),
  kind: z.enum(['prose', 'heading', 'list', 'quote', 'code', 'table', 'math']),
  label: z.string().nullable(),
  text: z.string(),
  adapted: z.boolean(),
});
export const VoicePrepared = z.looseObject({
  text: z.string(),
  segments: z.array(VoicePreparedSegment),
  mode: z.enum(['passthrough', 'deterministic', 'llm']),
  cached: z.boolean(),
  specialBlocks: z.number(),
});

export function parseVoice(input: unknown): VoiceValue {
  const result = Voice.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your voice settings. Try again.');
  return result.data;
}
export function parseVoiceTranscript(input: unknown): VoiceTranscript {
  const result = Transcript.safeParse(input);
  if (!result.success) throw new Error('Botroom sent an invalid transcription. Try again.');
  return result.data;
}
export function parseBrowserVoice(input: unknown): BrowserVoiceValue {
  const result = BrowserVoice.safeParse(input);
  if (!result.success)
    throw new Error('Botroom sent an invalid browser voice response. Try again.');
  return result.data;
}
export function parseVoicePrepared(input: unknown): VoicePreparedValue {
  const result = VoicePrepared.safeParse(input);
  if (!result.success) throw new Error('Botroom sent an invalid spoken narration response.');
  return result.data;
}
