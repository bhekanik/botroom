import WebSocket from 'ws';
import {
  BOTROOM_ACT_TOOL,
  openingPrompt,
  CLIENT_INPUT_RATE,
  CLIENT_OUTPUT_RATE,
  resamplePcm16,
  type RealtimeCallbacks,
  type RealtimeDriver,
  type RealtimeSessionConfig,
} from './protocol.ts';

type RealtimeProviderVariant = 'openai-live' | 'grok-voice' | 'fish-realtime';

const FISH_REALTIME_VOICE_RE = /^[0-9a-f]{32}$/;

function fishRealtimeUpgradeProblem(status: number | undefined): string | null {
  if (status === 401 || status === 403) return 'Fish Audio didn’t accept your key.';
  if (status === 402) return 'Fish Audio says your account is out of credit.';
  if (status === 429) return 'Fish Audio is at its session limit. Try again in a moment.';
  if (status === 503) return 'Fish Audio is temporarily unavailable. Try again in a moment.';
  return null;
}

function fishRealtimeCloseProblem(code: number, reason: string): string {
  if (code === 1012) return 'Fish Audio is restarting. Reconnect to start a new call.';
  if (code === 4002) return 'Fish Audio API key reached its spend limit.';
  if (code === 4008) return 'Fish Audio session reached its time limit.';
  if (reason.trim()) return `Fish Audio closed: ${reason.trim().slice(0, 140)}`;
  return 'Live voice session ended.';
}

type RealtimeServerEvent = {
  type?: string;
  delta?: string;
  transcript?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  error?: { message?: string; code?: string };
};

export function createOpenAiCompatibleRealtimeDriver(
  variant: RealtimeProviderVariant,
  config: RealtimeSessionConfig,
  callbacks: RealtimeCallbacks,
  openSocket: (url: string, headers: Record<string, string>) => WebSocket = (url, headers) =>
    new WebSocket(url, { headers }),
): RealtimeDriver {
  let ws: WebSocket | null = null;
  let closed = false;
  let ready = false;
  let speaking = false;
  let assistantTranscript = '';
  const pendingAudio: Buffer[] = [];

  const isGrok = variant === 'grok-voice';
  const isFish = variant === 'fish-realtime';
  const providerName = isFish ? 'Fish Audio' : isGrok ? 'Grok Voice' : 'OpenAI Live';
  const modelFallbacks = isFish
    ? [config.model, 'realtime-1-mini']
    : isGrok
      ? [config.model, 'grok-voice-latest', 'grok-voice-3.0']
      : [config.model, 'gpt-live-1.1', 'gpt-realtime-2.1-mini', 'gpt-realtime-2.1'];
  const uniqueModels = [...new Set(modelFallbacks.filter(Boolean))];

  function sendJson(payload: unknown): void {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function flushAssistantTranscript(): void {
    const text = assistantTranscript.trim();
    assistantTranscript = '';
    if (text) callbacks.onAssistantTranscript(text, true);
  }

  async function handleFunctionCall(event: RealtimeServerEvent): Promise<void> {
    const id = event.call_id || `call_${Date.now()}`;
    const name = event.name || BOTROOM_ACT_TOOL.name;
    let parsed: Record<string, unknown> = {};
    try {
      parsed = event.arguments ? (JSON.parse(event.arguments) as Record<string, unknown>) : {};
    } catch {
      parsed = { request: event.arguments ?? '' };
    }
    const request =
      typeof parsed.request === 'string' && parsed.request.trim()
        ? parsed.request.trim()
        : JSON.stringify(parsed);
    const statusLabel =
      typeof parsed.status_label === 'string' && parsed.status_label.trim()
        ? parsed.status_label.trim()
        : `Working with ${config.botName}`;

    callbacks.onToolStatus(statusLabel);
    callbacks.onPhase('thinking');
    let output: string;
    try {
      output = await callbacks.onToolCall({ id, name, request, urgentSummary: statusLabel });
    } catch (error) {
      output = `Error: ${error instanceof Error ? error.message : 'Action failed.'}`;
    } finally {
      callbacks.onToolStatus(null);
    }

    if (closed) return;
    sendJson({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: id,
        output,
      },
    });
    if (!isFish) sendJson({ type: 'response.create' });
  }

  function buildSessionUpdate(model: string): Record<string, unknown> {
    const tool = {
      type: 'function',
      name: BOTROOM_ACT_TOOL.name,
      description: BOTROOM_ACT_TOOL.description,
      parameters: BOTROOM_ACT_TOOL.parameters,
    };
    if (isFish) {
      const rawVoice = (config.providerConfig.voiceId || config.voice || '').trim().toLowerCase();
      const fishVoice = FISH_REALTIME_VOICE_RE.test(rawVoice) ? rawVoice : '';
      const rawLang = (config.language || '').trim();
      const baseLang = rawLang.toLowerCase().split('-')[0] || '';
      return {
        type: 'session.update',
        session: {
          type: 'realtime',
          instructions: config.systemPrompt,
          tools: [tool],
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
              transcription: baseLang ? { language: baseLang } : {},
            },
            output: {
              format: { type: 'audio/pcm', rate: CLIENT_OUTPUT_RATE },
              ...(fishVoice ? { voice: fishVoice } : {}),
            },
          },
          fish: {
            language: rawLang || 'auto',
            clock: 'wall',
            thinking: true,
            include_reasoning: false,
            audio_lead_ms: 100,
            no_backchannel: false,
          },
        },
      };
    }
    if (isGrok) {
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
          tools: [tool],
        },
      };
    }
    return {
      type: 'session.update',
      session: {
        type: 'realtime',
        model,
        instructions: config.systemPrompt,
        voice: config.voice || 'marin',
        modalities: ['text', 'audio'],
        input_audio_format: 'pcm16',
        output_audio_format: 'pcm16',
        input_audio_transcription: { model: 'gpt-4o-mini-transcribe' },
        turn_detection: {
          type: 'server_vad',
          threshold: 0.5,
          prefix_padding_ms: 300,
          silence_duration_ms: 400,
          create_response: true,
          interrupt_response: true,
        },
        tools: [tool],
        tool_choice: 'auto',
      },
    };
  }

  function sendAudioChunk(pcm16k: Buffer): void {
    const payload = isFish ? pcm16k : resamplePcm16(pcm16k, CLIENT_INPUT_RATE, 24_000);
    sendJson({
      type: 'input_audio_buffer.append',
      audio: payload.toString('base64'),
    });
  }

  function connectModel(model: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!config.apiKey) {
        reject(
          new Error(`${isFish ? 'Fish Audio' : isGrok ? 'xAI' : 'OpenAI'} API key is missing.`),
        );
        return;
      }
      const base = isFish
        ? 'wss://api.fish.audio/v1/realtime'
        : isGrok
          ? 'wss://api.x.ai/v1/realtime'
          : 'wss://api.openai.com/v1/realtime';
      const url = `${base}?model=${encodeURIComponent(model)}`;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${config.apiKey}`,
      };
      const socket = openSocket(url, headers);
      ws = socket;
      let settled = false;

      const setupTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.terminate();
          reject(new Error(`${variant} setup timed out for ${model}.`));
        }
      }, 10_000);

      socket.on('unexpected-response', (_request, response) => {
        const message = isFish
          ? (fishRealtimeUpgradeProblem(response.statusCode) ??
            'Fish Audio refused the connection.')
          : `${providerName} refused the connection (${response.statusCode ?? 0}).`;
        try {
          response.resume();
        } catch {}
        if (!settled) {
          settled = true;
          clearTimeout(setupTimer);
          reject(new Error(message));
        }
      });

      socket.on('open', () => {
        if (closed) {
          socket.close();
          return;
        }
        sendJson(buildSessionUpdate(model));
      });

      socket.on('message', (raw) => {
        if (closed) return;
        let event: RealtimeServerEvent;
        try {
          const text = typeof raw === 'string' ? raw : raw.toString('utf8');
          event = JSON.parse(text) as RealtimeServerEvent;
        } catch {
          return;
        }

        const type = event.type ?? '';
        if (type === 'session.created' || type === 'session.updated') {
          if (!settled && (type === 'session.updated' || isGrok)) {
            settled = true;
            clearTimeout(setupTimer);
            ready = true;
            callbacks.onReady({
              engine: variant,
              model,
              voice:
                (isFish ? config.providerConfig.voiceId || config.voice : config.voice) ||
                (isGrok ? 'eve' : 'marin'),
              inputSampleRate: CLIENT_INPUT_RATE,
              outputSampleRate: CLIENT_OUTPUT_RATE,
            });
            callbacks.onPhase('listening');
            sendJson({
              type: 'response.create',
              response: { instructions: openingPrompt(config) },
            });
            for (const buffered of pendingAudio.splice(0)) {
              sendAudioChunk(buffered);
            }
            resolve();
          }
          return;
        }

        if (type === 'input_audio_buffer.speech_started') {
          if (speaking) {
            speaking = false;
            flushAssistantTranscript();
            callbacks.onAudioClear();
          }
          callbacks.onPhase('listening');
          return;
        }

        if (type === 'input_audio_buffer.speech_stopped') {
          callbacks.onPhase('thinking');
          return;
        }

        if (type === 'conversation.item.input_audio_transcription.delta' && event.delta) {
          callbacks.onUserTranscript(event.delta, false);
          return;
        }

        if (type === 'conversation.item.input_audio_transcription.completed' && event.transcript) {
          const text = event.transcript.trim();
          if (text) callbacks.onUserTranscript(text, true);
          return;
        }

        if (
          (type === 'response.output_audio.delta' || type === 'response.audio.delta') &&
          event.delta
        ) {
          if (!speaking) {
            speaking = true;
            callbacks.onPhase('speaking');
          }
          callbacks.onAudioOut(Buffer.from(event.delta, 'base64'));
          return;
        }

        if (
          (type === 'response.output_audio_transcript.delta' ||
            type === 'response.audio_transcript.delta') &&
          event.delta
        ) {
          assistantTranscript += event.delta;
          callbacks.onAssistantTranscript(assistantTranscript.trim(), false);
          return;
        }

        if (
          type === 'response.output_audio.done' ||
          type === 'response.audio.done' ||
          type === 'response.done'
        ) {
          flushAssistantTranscript();
          if (speaking) {
            speaking = false;
            callbacks.onAudioDone();
          }
          callbacks.onPhase('listening');
          return;
        }

        if (type === 'response.function_call_arguments.done') {
          void handleFunctionCall(event);
          return;
        }

        if (type === 'error') {
          const message = event.error?.message || `${variant} returned an error.`;
          if (!settled) {
            settled = true;
            clearTimeout(setupTimer);
            socket.close();
            reject(new Error(message));
          } else {
            callbacks.onError(message, false);
          }
        }
      });

      socket.on('error', (err) => {
        clearTimeout(setupTimer);
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error(`${variant} connection failed.`));
        } else if (!closed) {
          callbacks.onError(`${providerName} connection interrupted.`, true);
        }
      });

      socket.on('close', (code, reasonBuf) => {
        clearTimeout(setupTimer);
        const reason = reasonBuf.toString('utf8');
        if (!settled) {
          settled = true;
          reject(
            new Error(
              isFish
                ? fishRealtimeCloseProblem(code, reason)
                : `${variant} rejected ${model} (${code}${reason ? `: ${reason.slice(0, 140)}` : ''}).`,
            ),
          );
        } else if (!closed) {
          flushAssistantTranscript();
          callbacks.onError(
            isFish
              ? fishRealtimeCloseProblem(code, reason)
              : reason
                ? `${providerName} closed: ${reason.slice(0, 140)}`
                : 'Live voice session ended.',
            true,
          );
        }
      });
    });
  }

  return {
    async connect() {
      let lastError: Error = new Error(`Could not connect to ${variant}.`);
      for (const model of uniqueModels) {
        if (closed) return;
        try {
          await connectModel(model);
          return;
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error));
          ws = null;
        }
      }
      throw lastError;
    },
    sendAudio(pcm16k) {
      if (closed || pcm16k.length === 0) return;
      if (!ready) {
        if (pendingAudio.length < 30) pendingAudio.push(pcm16k);
        return;
      }
      sendAudioChunk(pcm16k);
    },
    commit() {
      if (closed || !ready) return;
      sendJson({ type: 'input_audio_buffer.commit' });
      sendJson({ type: 'response.create' });
      callbacks.onPhase('thinking');
    },
    bargeIn() {
      if (closed) return;
      speaking = false;
      sendJson({ type: 'response.cancel' });
      callbacks.onAudioClear();
      callbacks.onPhase('listening');
    },
    close() {
      closed = true;
      ready = false;
      flushAssistantTranscript();
      try {
        ws?.close(1000, 'call_ended');
      } catch {}
      ws = null;
    },
  };
}
