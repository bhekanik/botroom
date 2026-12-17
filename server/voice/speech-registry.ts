import { CALL_ENGINE_DEFS } from './call-engines-registry.ts';
import type { ProviderConfig, ProviderSpec, SpeechRate } from './speech-contracts.ts';
import {
  CARAMEL_TONES,
  CARAMEL_VOICES,
  DEEPGRAM_VOICES,
  ENDPOINT_FIELDS,
  GEMINI_VOICES,
  OPENAI_VOICES,
  opts,
  select,
  text,
} from './speech-fields.ts';
export type {
  FieldOption,
  ProviderConfig,
  ProviderField,
  ProviderSpec,
  SpeechKind,
  SpeechRate,
} from './speech-contracts.ts';
export { DEEPGRAM_VOICES, GOOGLE_LOCALES, LANGUAGES } from './speech-fields.ts';

export const PRIVACY = Object.freeze({
  dpa: 'dpa',
  none: 'no-processor',
  noPublicDpa: 'no-public-dpa',
});

const defs: ProviderSpec[] = [
  {
    id: 'browser',
    kind: 'tts',
    label: 'Browser voice',
    credential: null,
    builtIn: true,
    price: 'Free, runs on this device.',
    privacy: {
      status: PRIVACY.none,
      note: 'Speech stays on this device. A few Chrome voices are cloud voices; pick a local one in the list.',
    },
    setup: {
      steps: [
        'Nothing to set up. The voice list comes from your browser and is saved on this device.',
      ],
      cost: 'Free.',
    },
    fields: [],
  },
  {
    id: 'kokoro',
    kind: 'tts',
    label: 'Kokoro or other OpenAI-compatible server',
    credential: 'kokoro',
    optionalCredential: true,
    selfHosted: true,
    price: 'Free (you run the server).',
    privacy: { status: PRIVACY.none, note: 'Synthesised on a machine you run. No processor.' },
    setup: {
      steps: [
        'Start Kokoro-FastAPI on a computer you control: docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest',
        'On an Apple Silicon Mac, clone github.com/remsky/Kokoro-FastAPI and run ./start-gpu_mac.sh for faster speech.',
        'Enter an address Botroom’s server can reach: http://localhost:8880 if it runs on the same machine, otherwise an https address on your private network.',
      ],
      linkLabel: 'Kokoro-FastAPI on GitHub',
      keysUrl: 'https://github.com/remsky/Kokoro-FastAPI',
      cost: 'Free. Not counted against your speech limit.',
    },
    fields: [
      ...ENDPOINT_FIELDS,
      text(
        'voice',
        'Voice',
        'af_heart',
        /^[A-Za-z0-9_+.-]{1,80}$/,
        'A Kokoro voice id, like af_heart or af_bella.',
      ),
      text('model', 'Model', 'kokoro', /^[A-Za-z0-9._:/-]{1,120}$/),
    ],
    tokenHelp: 'Bearer token (only if your server asks for one)',
  },
  {
    id: 'caramel',
    kind: 'tts',
    label: 'Caramel-2 (Apple Silicon MLX)',
    credential: 'caramel',
    optionalCredential: true,
    selfHosted: true,
    price: 'Free (runs offline on your Mac).',
    privacy: { status: PRIVACY.none, note: 'Synthesised on a machine you run. No processor.' },
    languages: 'English only. Two voices with six delivery tones and 24 kHz live PCM streaming.',
    setup: {
      steps: [
        'Run the Caramel-2 HTTP speech server on an Apple Silicon Mac (for example on port 8883) or expose it behind your home AI gateway.',
        'Enter the server address Botroom can reach, such as https://ai.justlivin.life (with your gateway bearer token) or https://your-mac.ts.net:8883.',
        'Pick Caramel Female or Caramel Male, choose a delivery tone, and save.',
      ],
      linkLabel: 'Caramel-2 on GitHub',
      keysUrl: 'https://github.com/naklecha/caramel-2',
      cost: 'Free. Not counted against your speech limit.',
    },
    fields: [
      ...ENDPOINT_FIELDS,
      select('voice', 'Voice', CARAMEL_VOICES, 'caramel-2-female'),
      select('tone', 'Tone', CARAMEL_TONES, 'normal'),
      text('model', 'Model', 'caramel-2', /^[A-Za-z0-9._:/-]{1,120}$/),
    ],
    tokenHelp: 'Bearer token (gateway key when routing through your AI gateway)',
  },
  {
    id: 'gemini-tts',
    kind: 'tts',
    label: 'Gemini TTS',
    credential: 'gemini',
    credentialLabel: 'Gemini API key',
    price: 'About $16.50 per million characters (Flash).',
    privacy: {
      status: PRIVACY.dpa,
      note: 'Paid-tier keys are covered by Google’s data processing terms. Free-tier data may be used for training, so use a billed key.',
    },
    setup: {
      steps: [
        'Open Google AI Studio and choose Get API key.',
        'Create the key in a Google Cloud project that has billing on.',
        'Copy the key. A free-tier key works but its data may be used for training.',
      ],
      keysUrl: 'https://aistudio.google.com/apikey',
      cost: 'Pay as you go, about $16.50 per million characters on Flash. The token price doubles on 1 Jan 2027.',
    },
    caveat: 'Use a billed key; free-tier data may be used for training.',
    fields: [
      select(
        'model',
        'Model',
        [
          { value: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS' },
          { value: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash-Lite TTS' },
        ],
        'gemini-3.8-flash-tts',
      ),
      select('voice', 'Voice', opts(GEMINI_VOICES), 'Kore'),
    ],
  },
  {
    id: 'google-tts',
    kind: 'tts',
    label: 'Google Cloud Text-to-Speech',
    credential: 'google-cloud',
    credentialLabel: 'Service-account key (JSON)',
    price: '$30 per million characters for Chirp 3 HD; the first million a month is free.',
    privacy: {
      status: PRIVACY.dpa,
      note: 'Covered by the Google Cloud data processing addendum. Confirm Text-to-Speech is in scope for your agreement.',
    },
    setup: {
      steps: [
        'In a Google Cloud project with billing on, enable the Cloud Text-to-Speech API (and Cloud Speech-to-Text API for dictation).',
        'Create a service account, give it the Cloud Speech Client role for dictation, then Keys, Add key, Create new key, JSON.',
        'Paste the whole JSON file here. Botroom signs in with it; it never leaves the server.',
      ],
      keysUrl: 'https://console.cloud.google.com/iam-admin/serviceaccounts',
      cost: 'Chirp 3 HD $30 per million characters after the free million each month.',
    },
    fields: [
      text(
        'voice',
        'Voice',
        'en-US-Chirp3-HD-Aoede',
        /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]{3,60}$/,
        'A voice name from the Google list. Its first two parts set the language.',
      ),
    ],
  },
  {
    id: 'deepgram',
    kind: 'tts',
    label: 'Deepgram Aura',
    credential: 'deepgram',
    credentialLabel: 'Deepgram API key',
    price: '$0.030 per thousand characters (Aura-2); $0.015 (classic Aura).',
    privacy: { status: PRIVACY.noPublicDpa, note: 'No public DPA found.' },
    setup: {
      steps: [
        'Sign in to the Deepgram console and open your project.',
        'Go to API Keys and choose Create a New API Key.',
        'Copy it when it is shown.',
      ],
      keysUrl: 'https://console.deepgram.com',
      cost: '$0.030 per thousand characters on Aura-2.',
    },
    fields: [
      {
        name: 'voice',
        label: 'Voice',
        type: 'select',
        options: DEEPGRAM_VOICES.map((v) => ({ value: v.id, label: v.label })),
        default: 'aura-2-thalia-en',
      },
    ],
  },
  {
    id: 'openai-tts',
    kind: 'tts',
    label: 'OpenAI voices',
    credential: 'openai',
    credentialLabel: 'OpenAI API key',
    deprecation: 'Retiring 6 Jan 2027',
    price: 'About $15 per million characters (tts-1); gpt-4o-mini-tts is billed by token.',
    privacy: {
      status: PRIVACY.dpa,
      note: 'OpenAI publishes a DPA covering API data. Check that yours is executed. Speech requests keep abuse logs for 30 days.',
    },
    setup: {
      steps: [
        'Open the OpenAI API keys page and choose Create new secret key.',
        'Add prepaid credit under Billing first; calls fail without it.',
        'If you restrict the key, allow the Audio models. Copy it when shown.',
      ],
      keysUrl: 'https://platform.openai.com/api-keys',
      cost: 'About $15 per million characters on tts-1.',
    },
    caveat: 'OpenAI shuts down gpt-4o-mini-tts, tts-1 and tts-1-hd on 6 Jan 2027.',
    fields: [
      select('model', 'Model', opts(['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd']), 'gpt-4o-mini-tts'),
      select('voice', 'Voice', opts(OPENAI_VOICES), 'marin'),
    ],
  },
  {
    id: 'elevenlabs',
    kind: 'tts',
    label: 'ElevenLabs',
    credential: 'elevenlabs',
    credentialLabel: 'ElevenLabs API key',
    price: '$0.04 per thousand characters (Flash and Turbo); $0.08 (v3).',
    privacy: { status: PRIVACY.dpa, note: 'ElevenLabs publishes a DPA (elevenlabs.io/dpa).' },
    setup: {
      steps: [
        'Open Developers, then API Keys in the ElevenLabs app, and choose Create API Key.',
        'If you restrict it, allow Text to Speech and Models (used to check the key).',
        'Copy the key. Paid usage needs a plan with credit.',
      ],
      keysUrl: 'https://elevenlabs.io/app/developers/api-keys',
      cost: '$0.04 per thousand characters on Flash.',
    },
    fields: [
      select(
        'model',
        'Model',
        opts(['eleven_flash_v2_5', 'eleven_turbo_v2_5', 'eleven_multilingual_v2', 'eleven_v3']),
        'eleven_flash_v2_5',
      ),
      text(
        'voiceId',
        'Voice id',
        '21m00Tcm4TlvDq8ikWAM',
        /^[A-Za-z0-9]{10,40}$/,
        'From your ElevenLabs voice library.',
      ),
    ],
  },
  {
    id: 'cartesia',
    kind: 'tts',
    label: 'Cartesia Sonic',
    credential: 'cartesia',
    credentialLabel: 'Cartesia API key',
    price: 'One credit per character; about $38 to $65 per million credits.',
    privacy: { status: PRIVACY.dpa, note: 'Cartesia publishes a DPA (cartesia.ai/legal/dpa).' },
    setup: {
      steps: [
        'Sign in to the Cartesia playground and open API Keys.',
        'Create a key. It starts sk_car_.',
        'Copy it when shown.',
      ],
      keysUrl: 'https://play.cartesia.ai/keys',
      cost: 'One credit per character, about $38 to $65 per million.',
    },
    fields: [
      select('model', 'Model', opts(['sonic-3.6', 'sonic-3.5', 'sonic-3']), 'sonic-3.6'),
      text(
        'voiceId',
        'Voice id',
        'db6b0ed5-d5d3-463d-ae85-518a07d3c2b4',
        /^[A-Za-z0-9-]{8,60}$/,
        'A voice id from the Cartesia voice library.',
      ),
    ],
  },
  {
    id: 'groq',
    kind: 'stt',
    label: 'Groq Whisper',
    credential: 'groq',
    credentialLabel: 'Groq API key',
    price: '$0.04 per hour of audio, at least 10 s per request.',
    privacy: { status: PRIVACY.dpa, note: 'Groq publishes a customer DPA for GroqCloud.' },
    setup: {
      steps: [
        'Sign in to the Groq console and open API Keys.',
        'Choose Create API Key and name it Botroom.',
        'Copy it. It starts gsk_.',
      ],
      keysUrl: 'https://console.groq.com/keys',
      cost: 'About $0.04 per hour of audio. The free tier has rate limits.',
    },
    fields: [],
  },
  {
    id: 'openai-stt',
    kind: 'stt',
    label: 'OpenAI gpt-transcribe',
    credential: 'openai',
    credentialLabel: 'OpenAI API key',
    price: '$0.0045 per minute (about $0.27 an hour).',
    privacy: {
      status: PRIVACY.dpa,
      note: 'OpenAI publishes a DPA covering API data. Check that yours is executed. Transcription requests keep no abuse logs.',
    },
    setup: {
      steps: [
        'Open the OpenAI API keys page and choose Create new secret key.',
        'Add prepaid credit under Billing first; calls fail without it.',
        'If you restrict the key, allow the Audio models. Copy it when shown.',
      ],
      keysUrl: 'https://platform.openai.com/api-keys',
      cost: '$0.0045 per minute.',
    },
    fields: [],
  },
  {
    id: 'google-stt',
    kind: 'stt',
    label: 'Google Cloud Speech-to-Text (Chirp)',
    credential: 'google-cloud',
    credentialLabel: 'Service-account key (JSON)',
    price: '$0.016 per minute (about $0.96 an hour).',
    privacy: {
      status: PRIVACY.dpa,
      note: 'Covered by the Google Cloud data processing addendum. Confirm Speech-to-Text is in scope for your agreement.',
    },
    languages:
      'Lists isiZulu (zu-ZA), isiXhosa (xh-ZA), Afrikaans (af-ZA) and Sepedi (nso-ZA). zu-ZA is documented for chirp_3 in the eu region and for chirp_2 in europe-west4 and asia-southeast1. Accuracy is unpublished; test it on a real clip.',
    setup: {
      steps: [
        'In a Google Cloud project with billing on, enable the Cloud Speech-to-Text API.',
        'Create a service account with the Cloud Speech Client role, then Keys, Add key, Create new key, JSON.',
        'Paste the whole JSON file here, then pick the region. zu-ZA needs eu for Chirp 3.',
      ],
      keysUrl: 'https://console.cloud.google.com/iam-admin/serviceaccounts',
      cost: '$0.016 per minute, about 24 times Groq.',
    },
    fields: [
      select(
        'region',
        'Region',
        opts(['eu', 'us', 'europe-west4', 'asia-southeast1']),
        'eu',
        'Chirp 3 runs in eu and us. Some languages are only in one region.',
      ),
      select('model', 'Model', opts(['chirp_3', 'chirp_2']), 'chirp_3'),
    ],
  },
  {
    id: 'deepgram-stt',
    kind: 'stt',
    label: 'Deepgram Nova',
    credential: 'deepgram',
    credentialLabel: 'Deepgram API key',
    price: 'About $0.26 per hour (pre-recorded Nova-3).',
    privacy: { status: PRIVACY.noPublicDpa, note: 'No public DPA found.' },
    setup: {
      steps: [
        'Sign in to the Deepgram console and open your project.',
        'Go to API Keys and choose Create a New API Key.',
        'Copy it when it is shown.',
      ],
      keysUrl: 'https://console.deepgram.com',
      cost: 'About $0.26 per hour on Nova-3.',
    },
    fields: [select('model', 'Model', opts(['nova-3']), 'nova-3')],
  },
  {
    id: 'whisper-local',
    kind: 'stt',
    label: 'Self-hosted speech-to-text (Whisper, Parakeet…)',
    credential: 'whisper-local',
    optionalCredential: true,
    selfHosted: true,
    price: 'Free (you run the server).',
    privacy: { status: PRIVACY.none, note: 'Transcribed on a machine you run. No processor.' },
    languages:
      'Depends on the model. Parakeet TDT 0.6B v3 covers 25 European languages and no African ones, and parakeet-api ignores the language setting. For isiZulu use Google Chirp.',
    setup: {
      steps: [
        'Whisper on any computer you control, with speaches (the whisper.cpp server also works): docker run --rm --detach --publish 8000:8000 --name speaches --volume hf-hub-cache:/home/ubuntu/.cache/huggingface/hub ghcr.io/speaches-ai/speaches:latest-cpu',
        'Parakeet on an Apple Silicon Mac, on port 8816 with model id parakeet-tdt-0.6b-v3: uv tool install "parakeet-api[mlx]" && parakeet-api download mlx && SERVER__HOST=127.0.0.1 parakeet-api serve',
        'Enter an address Botroom’s server can reach: http://localhost:8000 (speaches) or http://localhost:8816 (Parakeet) on the same machine, otherwise an https address on your private network, such as https://parakeet.example.com.',
      ],
      linkLabel: 'speaches installation guide',
      keysUrl: 'https://speaches.ai/installation/',
      cost: 'Free. Not counted against your speech limit.',
    },
    fields: [
      ...ENDPOINT_FIELDS,
      text(
        'model',
        'Model',
        'Systran/faster-whisper-small',
        /^[A-Za-z0-9._:/-]{1,120}$/,
        'The model id your server uses. whisper.cpp and parakeet-api ignore it.',
      ),
    ],
    tokenHelp: 'Bearer token (only if your server asks for one)',
  },
  ...CALL_ENGINE_DEFS,
];

export const RATES: Readonly<Record<string, SpeechRate>> = Object.freeze({
  groq: { perSecond: (0.04 * 1e6) / 3600, minSeconds: 10 },
  'openai-stt': { perSecond: (0.0045 * 1e6) / 60, minSeconds: 1 },
  'google-stt': { perSecond: (0.016 * 1e6) / 60, minSeconds: 1 },
  'deepgram-stt': { perSecond: (0.26 * 1e6) / 3600, minSeconds: 1 },
  deepgram: { perChar: { 'aura-2-': 30, 'aura-': 15 } },
  'openai-tts': { perChar: 15 },
  'gemini-tts': { perChar: { 'gemini-3.8-flash-tts': 16.5, 'gemini-3.8-flash-lite-tts': 11 } },
  'google-tts': { perChar: 30 },
  elevenlabs: {
    perChar: {
      eleven_flash_v2_5: 40,
      eleven_turbo_v2_5: 40,
      eleven_multilingual_v2: 80,
      eleven_v3: 80,
    },
  },
  cartesia: { perChar: 65 },
});

export function ttsMicros(provider: string, config: ProviderConfig, characters: number): number {
  const rate = RATES[provider]?.perChar;
  if (rate === undefined) return 0;
  const key =
    provider === 'deepgram'
      ? (config.voice ?? '').startsWith('aura-2-')
        ? 'aura-2-'
        : 'aura-'
      : config.model;
  const perChar =
    typeof rate === 'number' ? rate : (rate[key as string] ?? Math.max(...Object.values(rate)));
  return Math.round(characters * perChar);
}
export function sttMicros(provider: string, seconds: number): number {
  const rate = RATES[provider];
  return rate?.perSecond === undefined
    ? 0
    : Math.round(Math.max(seconds, rate.minSeconds) * rate.perSecond);
}

const byId = new Map(defs.map((def) => [def.id, Object.freeze(def)]));
export const providerSpec = (id: unknown): ProviderSpec | null =>
  typeof id === 'string' ? (byId.get(id) ?? null) : null;
export const ALL_PROVIDERS = Object.freeze(defs.map((def) => byId.get(def.id)!));
export const credentialLabel = <Credential extends string | null>(
  credential: Credential,
): string | Credential => {
  const owner = defs.find((def) => def.credential === credential);
  return owner?.credentialLabel ?? owner?.label ?? credential;
};
export const defaultConfig = (spec: ProviderSpec) =>
  Object.fromEntries(
    spec.fields
      .filter((field) => field.default !== undefined)
      .map((field) => [field.name, field.default]),
  ) as ProviderConfig;
