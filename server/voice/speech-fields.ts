import type { FieldOption, ProviderField } from './speech-contracts.ts';

export const select = (
  name: string,
  label: string,
  options: FieldOption[],
  def: string,
  help?: string,
): ProviderField => ({ name, label, type: 'select', options, default: def, help });
export const text = (
  name: string,
  label: string,
  def: string,
  pattern: RegExp,
  help?: string,
): ProviderField => ({ name, label, type: 'text', default: def, pattern: pattern.source, help });

export const GEMINI_VOICES = [
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
];
export const OPENAI_VOICES = [
  'marin',
  'cedar',
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
];
export const DEEPGRAM_VOICES = Object.freeze([
  { id: 'aura-2-thalia-en', label: 'Thalia' },
  { id: 'aura-2-andromeda-en', label: 'Andromeda' },
  { id: 'aura-2-apollo-en', label: 'Apollo' },
  { id: 'aura-2-orion-en', label: 'Orion' },
  { id: 'aura-asteria-en', label: 'Asteria (classic)' },
]);
export const CARAMEL_VOICES: FieldOption[] = [
  { value: 'caramel-2-female', label: 'Caramel Female' },
  { value: 'caramel-2-male', label: 'Caramel Male' },
];
export const CARAMEL_TONES: FieldOption[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'thinking', label: 'Thinking' },
  { value: 'happy', label: 'Happy' },
  { value: 'excited', label: 'Excited' },
  { value: 'serious', label: 'Serious' },
  { value: 'shout', label: 'Shout' },
];
export const GROK_VOICES = ['eve', 'ara', 'rex', 'sal', 'leo'];
export const FISH_VOICES: FieldOption[] = [
  { value: '1c8ce946e6c847e6a3b32a88cce2a1e4', label: 'Clara' },
  { value: 'ea43bb2019214265a675f69fe4bcc14e', label: 'Nora' },
  { value: 'a47bfeff3bc1493cb92a04c8fe4eb762', label: 'Owen' },
  { value: 'b905eff67d954eb7bbe0754e6e62b3ea', label: 'Marco' },
  { value: 'f022291776c7474eb71403c454142ba6', label: 'Milo' },
  { value: 'c2bc3b0c9c7943f3a49e5b7cdb730792', label: 'Jonah' },
  { value: '95df3b76803249da8b36795a55e9a535', label: 'Harper' },
  { value: 'c4e84d4cd97b4153bcd78560460f1c61', label: 'Patricia' },
  { value: '90f9c20fa030430c85ddf3b6608ed1ad', label: 'Maddie' },
  { value: '283c705d24334216964ff9ec67c6b987', label: 'Ethan' },
  { value: '6b352181d9064977b3ec46de5cf01b39', label: 'Tyler' },
  { value: 'd50f7dccfb994c238f639be665dc325b', label: 'Brianna' },
];
export const FISH_VOICE_DEFAULT = FISH_VOICES[0]!.value;
export const FISH_REALTIME_VOICE_DEFAULT = '2321552f1b0d4120b89e59a108bfa9d7';
export const FISH_REALTIME_VOICES: FieldOption[] = [
  { value: FISH_REALTIME_VOICE_DEFAULT, label: 'Reese (default)' },
  ...FISH_VOICES,
];
export const GEMINI_LIVE_MODELS: FieldOption[] = [
  { value: 'gemini-3.8-live', label: 'Gemini 3.8 Live (native audio, recommended)' },
  { value: 'gemini-3.1-flash-live-preview', label: 'Gemini 3.1 Flash Live (preview)' },
  { value: 'gemini-2.5-flash-native-audio-preview', label: 'Gemini 2.5 Flash Native Audio' },
];
export const OPENAI_LIVE_MODELS: FieldOption[] = [
  { value: 'gpt-live-1.1', label: 'GPT-Live 1.1 ($0.05/min, built for agent tools)' },
  { value: 'gpt-realtime-2.1-mini', label: 'GPT Realtime 2.1 Mini (~$0.03/min, fast)' },
  { value: 'gpt-realtime-2.1', label: 'GPT Realtime 2.1 (~$0.08/min, highest quality)' },
];
export const GROK_VOICE_MODELS: FieldOption[] = [
  { value: 'grok-voice-latest', label: 'Grok Voice Latest ($0.08/min)' },
  { value: 'grok-voice-3.0', label: 'Grok Voice 3.0 ($0.08/min)' },
  { value: 'grok-voice-think-fast-1.0', label: 'Grok Voice Think Fast 1.0' },
];
export const CASCADE_STT_OPTIONS: FieldOption[] = [
  { value: 'auto', label: 'Automatic (Deepgram Nova-3 WS when ready, else configured STT)' },
  { value: 'deepgram-ws', label: 'Deepgram Nova-3 WebSocket (live streaming)' },
  { value: 'configured', label: 'Use default Dictation provider' },
];
export const CASCADE_TTS_OPTIONS: FieldOption[] = [
  { value: 'auto', label: 'Automatic (fastest ready streaming TTS)' },
  { value: 'caramel-pcm', label: 'Caramel-2 (self-hosted 24kHz PCM stream)' },
  { value: 'deepgram-ws', label: 'Deepgram Aura-2 WebSocket (live PCM)' },
  { value: 'cartesia-ws', label: 'Cartesia Sonic WebSocket (~80ms PCM)' },
  { value: 'elevenlabs-ws', label: 'ElevenLabs Flash WebSocket (~90ms PCM)' },
  { value: 'openai-pcm', label: 'OpenAI TTS (raw 24kHz PCM)' },
  { value: 'configured', label: 'Use default Read aloud provider' },
];
export const opts = (list: string[]): FieldOption[] =>
  list.map((value) => ({ value, label: value }));

export const ENDPOINT_FIELDS: ProviderField[] = [
  {
    name: 'baseUrl',
    label: 'Server address',
    type: 'url',
    required: true,
    help: 'The address Botroom’s server reaches. https, or http only on the same machine.',
  },
  {
    name: 'reachVia',
    label: 'Reach it through (optional)',
    type: 'ip',
    help: 'An IP address to connect to while keeping the name above for TLS, like curl --resolve.',
  },
];

export const GOOGLE_LOCALES: Readonly<Record<string, string>> = Object.freeze({
  en: 'en-US',
  zu: 'zu-ZA',
  xh: 'xh-ZA',
  af: 'af-ZA',
  nso: 'nso-ZA',
});

export const LANGUAGES = Object.freeze([
  { value: 'auto', label: 'Detect automatically' },
  { value: 'en', label: 'English' },
  { value: 'en-ZA', label: 'English (South Africa)' },
  { value: 'af', label: 'Afrikaans' },
  { value: 'zu', label: 'isiZulu' },
  { value: 'xh', label: 'isiXhosa' },
  { value: 'nso', label: 'Sepedi' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'es', label: 'Spanish' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'sw', label: 'Swahili' },
]);
