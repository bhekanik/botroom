type OperationBuilder = (
  operationId: string,
  description: string,
  response: string,
  options?: { parameters?: unknown[]; body?: string; status?: string; refusals?: string[] },
) => unknown;
type Parameter = (name: string) => unknown;

export function voiceSettingsOpenApiPaths({
  operation,
  query,
  json,
  refusals,
}: {
  operation: OperationBuilder;
  query: Parameter;
  json: (name: string) => Record<string, unknown>;
  refusals: string[];
}) {
  return {
    '/api/v1/voice': {
      get: operation(
        'voice.read',
        "The signed-in account's speech settings, every provider and the state of each key",
        'Voice',
      ),
    },
    '/api/v1/voice/settings': {
      post: operation(
        'voice.settings',
        'Which speech providers, voice, speed, language and read-aloud the account uses',
        'Voice',
        { body: 'VoiceSettings', refusals },
      ),
    },
    '/api/v1/voice/keys': {
      post: operation(
        'voice.key.set',
        "A speech provider's key checked and saved for the account; it never comes back, only its last four characters",
        'Voice',
        { body: 'VoiceKey', refusals },
      ),
    },
    '/api/v1/voice/keys/remove': {
      post: operation('voice.key.remove', 'A speech key removed', 'Voice', {
        body: 'VoiceKeyRemove',
        refusals,
      }),
    },
    '/api/v1/voice/providers': {
      post: operation(
        'voice.provider.save',
        'The address, settings and token of a speech server the account runs, saved',
        'Voice',
        { body: 'VoiceProviderSave', refusals },
      ),
    },
    '/api/v1/voice/providers/remove': {
      post: operation('voice.provider.remove', 'A speech server removed', 'Voice', {
        body: 'VoiceProviderRemove',
        refusals,
      }),
    },
    '/api/v1/voice/transcribe': {
      post: {
        operationId: 'voice.transcribe',
        parameters: [
          query('chat'),
          query('provider'),
          { name: 'X-Botroom-Context', in: 'header', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'audio/*': { schema: { type: 'string', format: 'binary' } } },
        },
        responses: {
          '200': {
            description: "The recording as text, on the account's own speech key",
            content: json('VoiceTranscriptEnvelope'),
          },
          '413': { description: 'A recording over two minutes', content: json('ErrorEnvelope') },
        },
      },
    },
    '/api/v1/voice/speak': {
      post: {
        operationId: 'voice.speak',
        parameters: [
          query('chat'),
          { name: 'X-Botroom-Context', in: 'header', required: true, schema: { type: 'string' } },
        ],
        requestBody: { required: true, content: json('VoiceSpeak') },
        responses: {
          '200': {
            description:
              "Audio the server made (the engine is in X-Botroom-Voice), or a note that the browser's own voice reads it",
            content: {
              'audio/*': { schema: { type: 'string', format: 'binary' } },
              ...json('BrowserVoiceEnvelope'),
            },
          },
        },
      },
    },
    '/api/v1/voice/prepare': {
      post: {
        operationId: 'voice.prepare',
        parameters: [
          query('chat'),
          { name: 'X-Botroom-Context', in: 'header', required: true, schema: { type: 'string' } },
        ],
        requestBody: { required: true, content: json('VoicePrepare') },
        responses: {
          '200': {
            description:
              'Faithful spoken narration segments for a bot reply, adapting code, tables, and dense syntax while bypassing plain prose',
            content: json('VoicePreparedEnvelope'),
          },
        },
      },
    },
  };
}
