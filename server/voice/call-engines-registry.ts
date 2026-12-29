import type { ProviderSpec } from './speech-contracts.ts';
import {
  CASCADE_STT_OPTIONS,
  CASCADE_TTS_OPTIONS,
  FISH_REALTIME_VOICES,
  FISH_REALTIME_VOICE_DEFAULT,
  FISH_VOICE_DEFAULT,
  FISH_VOICES,
  GEMINI_LIVE_MODELS,
  GEMINI_VOICES,
  GROK_VOICES,
  GROK_VOICE_MODELS,
  OPENAI_LIVE_MODELS,
  OPENAI_VOICES,
  opts,
  select,
  text,
} from './speech-fields.ts';

const PRIVACY = {
  dpa: 'dpa',
  none: 'no-processor',
  noPublic: 'no-public-dpa',
} as const;

export const CALL_ENGINE_DEFS: ProviderSpec[] = [
  {
    id: 'call-auto',
    kind: 'call',
    label: 'Automatic (best ready live engine)',
    builtIn: true,
    credential: null,
    price:
      'Uses whichever live engine is ready (OpenAI Live → Gemini Live → Grok Voice → Fish Audio → Streaming Cascade).',
    privacy: {
      status: PRIVACY.none,
      note: 'Picks the lowest-latency engine you already have keys for.',
    },
    setup: {
      steps: [
        'Works immediately with no extra setup.',
        'Add an OpenAI, Gemini, xAI or Fish Audio key below for native speech-to-speech, or a Deepgram key for real-time Streaming Cascade.',
      ],
      cost: 'Depends on the selected engine.',
    },
    fields: [],
  },
  {
    id: 'gemini-live',
    kind: 'call',
    label: 'Google Gemini Live (native audio)',
    credential: 'gemini',
    credentialLabel: 'Gemini API key',
    price: 'About $0.02–0.03 per minute (native bidirectional audio).',
    privacy: {
      status: PRIVACY.dpa,
      note: 'Uses your Gemini API key over bidirectional audio WebSocket. Delegates real bot tools to Botroom.',
    },
    languages: 'Broad multilingual live speech and interruption support.',
    setup: {
      steps: [
        'Reuses your Gemini API key if already connected for Read aloud, or create one in Google AI Studio.',
        'Pick your Gemini Live model and voice below, then make it your default live call engine.',
      ],
      linkLabel: 'Google AI Studio API keys',
      keysUrl: 'https://aistudio.google.com/apikey',
      cost: 'About $0.02–0.03 per minute of live conversation.',
    },
    fields: [
      select(
        'model',
        'Model',
        GEMINI_LIVE_MODELS,
        'gemini-3.8-live',
        'Native audio model for live bot calls.',
      ),
      select('voice', 'Voice', opts(GEMINI_VOICES), 'Puck'),
    ],
  },
  {
    id: 'openai-live',
    kind: 'call',
    label: 'OpenAI Realtime (native audio)',
    credential: 'openai',
    credentialLabel: 'OpenAI API key',
    price: '~$0.03–0.08/min (gpt-realtime-2.1-mini / gpt-realtime-2.1).',
    privacy: {
      status: PRIVACY.dpa,
      note: 'OpenAI Realtime API over your own OpenAI API key (separate from ChatGPT subscription).',
    },
    languages: 'Natural full-duplex English and multilingual speech with native barge-in.',
    caveat:
      'Requires a pay-as-you-go OpenAI API key; ChatGPT OAuth sign-in does not cover Realtime.',
    setup: {
      steps: [
        'Create or reuse an OpenAI API key at platform.openai.com.',
        'Choose gpt-realtime-2.1 (highest quality) or gpt-realtime-2.1-mini (faster, lower cost) and pick a voice.',
      ],
      linkLabel: 'OpenAI API keys',
      keysUrl: 'https://platform.openai.com/api-keys',
      cost: '~$0.08/min active for gpt-realtime-2.1, ~$0.03/min for gpt-realtime-2.1-mini.',
    },
    fields: [
      select(
        'model',
        'Model',
        OPENAI_LIVE_MODELS,
        'gpt-realtime-2.1',
        'GPT Realtime 2.1 is OpenAI’s flagship native speech-to-speech model on /v1/realtime.',
      ),
      select('voice', 'Voice', opts(OPENAI_VOICES), 'marin'),
    ],
  },
  {
    id: 'grok-voice',
    kind: 'call',
    label: 'xAI Grok Voice (native audio)',
    credential: 'xai',
    credentialLabel: 'xAI API key',
    price: '$0.08 per minute flat.',
    privacy: {
      status: PRIVACY.noPublic,
      note: 'xAI Realtime Voice API over WebSocket using your xAI API key.',
    },
    languages: 'Low-latency English and multilingual conversational speech.',
    setup: {
      steps: [
        'Sign in at console.x.ai and create an API key (starts with xai-).',
        'Paste it below, pick your Grok Voice model and persona, and set it as default.',
      ],
      linkLabel: 'xAI Console API keys',
      keysUrl: 'https://console.x.ai/',
      cost: '$0.08/min flat.',
    },
    fields: [
      select('model', 'Model', GROK_VOICE_MODELS, 'grok-voice-latest'),
      select('voice', 'Voice', opts(GROK_VOICES), 'eve'),
    ],
  },
  {
    id: 'fish-realtime',
    kind: 'call',
    label: 'Fish Audio Realtime1-Mini (speech-to-speech, $1.20/hr)',
    credential: 'fish',
    credentialLabel: 'Fish Audio API key',
    price: '$1.20 per session hour ($0.02 a minute, billed per second).',
    privacy: {
      status: PRIVACY.noPublic,
      note: 'Fish Audio Realtime1-Mini hears the caller directly and speaks replies over WebSocket, calling Botroom for tools. No public data processing addendum found.',
    },
    languages: 'Evaluated on English calls; supports BCP-47 speech language tags.',
    setup: {
      steps: [
        'Create a Fish Audio API key. Realtime1-Mini needs the realtime:write scope, which Classic keys include.',
        'Add credit to Fish Audio: sessions cost $1.20 an hour, billed per second.',
        'Paste the key below, pick a voice, and make it your default live engine.',
      ],
      linkLabel: 'Fish Audio API keys',
      keysUrl: 'https://fish.audio/app/api-keys/',
      cost: '$1.20 per session hour ($0.02/min, billed per second).',
    },
    fields: [
      select(
        'voice',
        'Voice',
        FISH_REALTIME_VOICES,
        FISH_REALTIME_VOICE_DEFAULT,
        'The Fish voice Realtime1-Mini speaks with.',
      ),
      text(
        'voiceId',
        'Custom voice ID (optional)',
        '',
        /^(?:[0-9a-f]{32})?$/,
        'A 32-character lowercase hex Fish Voice Library ID, which overrides the voice above.',
      ),
    ],
  },
  {
    id: 'fish-live',
    kind: 'call',
    label: 'Fish Audio Live (full-duplex voice, your bot answers)',
    credential: 'fish',
    credentialLabel: 'Fish Audio API key',
    price: '$1.00 per session hour (about $0.017 a minute).',
    privacy: {
      status: PRIVACY.noPublic,
      note: 'Fish Audio hears the caller and speaks your bot’s replies over its Duplex API. No public data processing addendum found.',
    },
    languages:
      'Speaks English, Chinese, Japanese, Spanish, Portuguese, French, German and Korean. Callers may speak any language Fish hears; an account language outside that list is spoken as English.',
    caveat: 'Fish Audio closes a live session at 30 minutes.',
    setup: {
      steps: [
        'Create a Fish Audio API key. The Duplex API needs the realtime:write scope, which Classic keys include.',
        'Add credit to Fish Audio: a live session costs $1.00 an hour, billed per second.',
        'Paste the key below, pick a voice, and make it your default live engine.',
      ],
      linkLabel: 'Fish Audio API keys',
      keysUrl: 'https://fish.audio/app/api-keys/',
      cost: '$1.00 per session hour, at most $0.50 for a 30-minute session.',
    },
    fields: [
      select('voice', 'Voice', FISH_VOICES, FISH_VOICE_DEFAULT, 'The Fish voice the caller hears.'),
      text(
        'voiceId',
        'Custom voice ID (optional)',
        '',
        /^(?:[A-Za-z0-9]{6,128})?$/,
        'A Fish Voice Library ID, which overrides the voice above.',
      ),
    ],
  },
  {
    id: 'call-cascade',
    kind: 'call',
    label: 'Streaming Cascade (live STT + your bot + streaming TTS)',
    builtIn: true,
    credential: null,
    price: 'About $0.01/min (runs directly on your bot’s model and ChatGPT subscription).',
    privacy: {
      status: PRIVACY.none,
      note: 'Streams mic audio to your STT provider, runs your bot natively, and streams raw PCM TTS back.',
    },
    setup: {
      steps: [
        'Runs directly on your bot’s real model (including ChatGPT OAuth) with full tools and memory.',
        'For sub-second feel, connect Deepgram (Nova-3 WS + Aura-2 WS), Cartesia, or ElevenLabs.',
      ],
      cost: 'Only your streaming STT + TTS usage (~$0.01/min).',
    },
    fields: [
      select('sttStream', 'Live speech-to-text', CASCADE_STT_OPTIONS, 'auto'),
      select('ttsStream', 'Live text-to-speech', CASCADE_TTS_OPTIONS, 'auto'),
    ],
  },
  {
    id: 'call-classic',
    kind: 'call',
    label: 'Classic Turn-by-Turn (legacy HTTP)',
    builtIn: true,
    credential: null,
    price: 'Uses your default Dictation and Read aloud providers one turn at a time.',
    privacy: {
      status: PRIVACY.none,
      note: 'Original non-streaming voice mode over HTTP.',
    },
    setup: {
      steps: [
        'Always available as a fallback when you prefer turn-by-turn HTTP dictation and read-aloud.',
      ],
      cost: 'Uses your configured Dictation and Read aloud rates.',
    },
    fields: [],
  },
];
