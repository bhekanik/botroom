import {
  BOTROOM_ACT_TOOL,
  CLIENT_INPUT_RATE,
  CLIENT_OUTPUT_RATE,
  END_CALL_TOOL,
  type RealtimeSessionConfig,
} from './protocol.ts';

export type RealtimeProviderVariant = 'openai-live' | 'grok-voice' | 'fish-realtime';

export type RealtimeServerEvent = {
  type?: string;
  delta?: string;
  transcript?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  response?: {
    status?: string;
    status_details?: {
      error?: { message?: string; code?: string };
    };
  };
  error?: { message?: string; code?: string };
};

export function resolveOpenAiCompatibleProvider(
  variant: RealtimeProviderVariant,
  configuredModel: string,
) {
  const isGrok = variant === 'grok-voice';
  const isFish = variant === 'fish-realtime';
  const openaiConfigured =
    !isFish && !isGrok && configuredModel.startsWith('gpt-live-') ? '' : configuredModel;
  const modelFallbacks = isFish
    ? [configuredModel, 'realtime-1-mini']
    : isGrok
      ? [configuredModel, 'grok-voice-latest', 'grok-voice-3.0']
      : [openaiConfigured, 'gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'gpt-realtime-1.5'];
  return {
    isGrok,
    isFish,
    providerName: isFish ? 'Fish Audio' : isGrok ? 'Grok Voice' : 'OpenAI Live',
    missingKeyMessage: `${isFish ? 'Fish Audio' : isGrok ? 'xAI' : 'OpenAI'} API key is missing.`,
    wsBase: isFish
      ? 'wss://api.fish.audio/v1/realtime'
      : isGrok
        ? 'wss://api.x.ai/v1/realtime'
        : 'wss://api.openai.com/v1/realtime',
    uniqueModels: [...new Set(modelFallbacks.filter(Boolean))],
  };
}

const FISH_REALTIME_VOICE_RE = /^[0-9a-f]{32}$/;

export function fishRealtimeUpgradeProblem(status: number | undefined): string | null {
  if (status === 401 || status === 403) return 'Fish Audio didn’t accept your key.';
  if (status === 402) return 'Fish Audio says your account is out of credit.';
  if (status === 429) return 'Fish Audio is at its session limit. Try again in a moment.';
  if (status === 503) return 'Fish Audio is temporarily unavailable. Try again in a moment.';
  return null;
}

export function fishRealtimeCloseProblem(code: number, reason: string): string {
  if (code === 1012) return 'Fish Audio is restarting. Reconnect to start a new call.';
  if (code === 4002) return 'Fish Audio API key reached its spend limit.';
  if (code === 4008) return 'Fish Audio session reached its time limit.';
  if (reason.trim()) return `Fish Audio closed: ${reason.trim().slice(0, 140)}`;
  return 'Live voice session ended.';
}

export function buildOpenAiCompatibleSessionUpdate(
  variant: RealtimeProviderVariant,
  config: RealtimeSessionConfig,
  model: string,
): Record<string, unknown> {
  const tools = [BOTROOM_ACT_TOOL, END_CALL_TOOL].map((spec) => ({
    type: 'function',
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
  }));

  if (variant === 'fish-realtime') {
    const rawVoice = (config.providerConfig.voiceId || config.voice || '').trim().toLowerCase();
    const fishVoice = FISH_REALTIME_VOICE_RE.test(rawVoice) ? rawVoice : '';
    const rawLang = (config.language || '').trim();
    const isAuto = !rawLang || rawLang.toLowerCase() === 'auto';
    const effectiveLang = isAuto ? 'en' : rawLang;
    const baseLang = effectiveLang.toLowerCase().split('-')[0] || 'en';
    return {
      type: 'session.update',
      session: {
        type: 'realtime',
        instructions: config.systemPrompt,
        tools,
        tool_choice: 'auto',
        output_modalities: ['audio'],
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: CLIENT_INPUT_RATE },
            turn_detection: {
              type: 'semantic_vad',
              eagerness: 'auto',
              create_response: true,
              interrupt_response: true,
            },
            transcription: { language: baseLang },
          },
          output: {
            format: { type: 'audio/pcm', rate: CLIENT_OUTPUT_RATE },
            ...(fishVoice ? { voice: fishVoice } : {}),
          },
        },
        fish: {
          language: effectiveLang,
          clock: 'wall',
          thinking: true,
          include_reasoning: false,
          audio_lead_ms: 100,
          no_backchannel: true,
        },
      },
    };
  }

  if (variant === 'grok-voice') {
    return {
      type: 'session.update',
      session: {
        voice: config.voice || 'eve',
        instructions: config.systemPrompt,
        turn_detection: { type: 'server_vad' },
        audio: {
          input: { format: { type: 'audio/pcm', rate: 24_000 } },
          output: { format: { type: 'audio/pcm', rate: 24_000 } },
        },
        tools,
      },
    };
  }

  const rawLang = (config.language || '').trim();
  const isAuto = !rawLang || rawLang.toLowerCase() === 'auto';
  const baseLang = (isAuto ? 'en' : rawLang).toLowerCase().split('-')[0] || 'en';
  return {
    type: 'session.update',
    session: {
      type: 'realtime',
      model,
      instructions: config.systemPrompt,
      output_modalities: ['audio'],
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: CLIENT_OUTPUT_RATE },
          noise_reduction: { type: 'near_field' },
          transcription: {
            model: 'gpt-4o-transcribe',
            language: baseLang,
            prompt:
              'Transcribe short replies, corrections and names in the spoken language. Preserve negations and who is doing each task.',
          },
          turn_detection: {
            type: 'server_vad',
            threshold: 0.65,
            prefix_padding_ms: 400,
            silence_duration_ms: 850,
            create_response: true,
            interrupt_response: true,
          },
        },
        output: {
          format: { type: 'audio/pcm', rate: CLIENT_OUTPUT_RATE },
          voice: config.voice || 'marin',
        },
      },
      tools,
      tool_choice: 'auto',
    },
  };
}
