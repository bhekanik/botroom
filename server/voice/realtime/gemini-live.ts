import WebSocket from 'ws';
import { BRIEF_ALREADY_REQUESTED, createCallerTranscriptTracker } from './caller-transcript.ts';
import {
  backgroundLookupAck,
  checkEndCallAgainstLookups,
  createBackgroundLookupQueue,
  END_CALL_ACK,
  parseRealtimeActArgs,
  runBackgroundLookup,
} from './background-lookups.ts';
import { createHangupTimer } from './hangup-timer.ts';
import { createPlaybackClock } from './playback-clock.ts';
import {
  BOTROOM_ACT_TOOL,
  END_CALL_TOOL,
  openingPrompt,
  CLIENT_INPUT_RATE,
  CLIENT_OUTPUT_RATE,
  type RealtimeCallbacks,
  type RealtimeDriver,
  type RealtimeSessionConfig,
} from './protocol.ts';

const GEMINI_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

const FALLBACK_MODELS = [
  'gemini-3.8-live',
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-preview',
];

type GeminiServerMessage = {
  setupComplete?: Record<string, unknown>;
  serverContent?: {
    interrupted?: boolean;
    turnComplete?: boolean;
    generationComplete?: boolean;
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: {
      parts?: Array<{
        text?: string;
        inlineData?: { mimeType?: string; data?: string };
      }>;
    };
  };
  toolCall?: {
    functionCalls?: Array<{
      id?: string;
      name?: string;
      args?: Record<string, unknown>;
    }>;
  };
};

export function createGeminiLiveDriver(
  config: RealtimeSessionConfig,
  callbacks: RealtimeCallbacks,
  openSocket = (url: string) => new WebSocket(url),
): RealtimeDriver {
  let ws: WebSocket | null = null;
  let closed = false;
  let ready = false;
  const callerSpeech = createCallerTranscriptTracker();
  let assistantTranscriptBuffer = '';
  let speaking = false;
  let spokeSinceUser = false;
  const playback = createPlaybackClock();
  const hangup = createHangupTimer((reason) => {
    if (!closed) callbacks.onEndCall?.(reason);
  });
  let pendingToolFlushTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingToolResponses: Array<{ id: string; name: string; response: { output: string } }> =
    [];
  const pendingAudio: Buffer[] = [];
  const backgroundLookups = createBackgroundLookupQueue((text, triggerResponse) => {
    if (closed) return;
    sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: triggerResponse,
      },
    });
  }, callbacks.onLookupsSpoken);

  const modelOrder = [
    config.model,
    ...FALLBACK_MODELS.filter((candidate) => candidate !== config.model),
  ];

  function sendJson(payload: unknown): void {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function flushUserTranscript(): void {
    const pending = callerSpeech.pending();
    if (!pending) return;
    const text = callerSpeech.completed(pending);
    if (text) callbacks.onUserTranscript(text, true);
  }

  function flushAssistantTranscript(): void {
    const text = assistantTranscriptBuffer.trim();
    assistantTranscriptBuffer = '';
    if (text) callbacks.onAssistantTranscript(text, true);
  }

  function clearTimers(): void {
    hangup.cancel();
    if (pendingToolFlushTimer) clearTimeout(pendingToolFlushTimer);
    pendingToolFlushTimer = null;
    backgroundLookups.close();
  }

  function flushPendingToolResponses(): void {
    if (pendingToolFlushTimer) clearTimeout(pendingToolFlushTimer);
    pendingToolFlushTimer = null;
    if (closed || pendingToolResponses.length === 0) return;
    sendJson({ toolResponse: { functionResponses: pendingToolResponses.splice(0) } });
  }

  function deliverToolResponses(
    functionResponses: Array<{ id: string; name: string; response: { output: string } }>,
  ): void {
    if (closed || functionResponses.length === 0) return;
    if (speaking) {
      pendingToolResponses.push(...functionResponses);
      if (!pendingToolFlushTimer) {
        pendingToolFlushTimer = setTimeout(() => {
          pendingToolFlushTimer = null;
          flushPendingToolResponses();
        }, 6_000);
        pendingToolFlushTimer.unref?.();
      }
      return;
    }
    sendJson({ toolResponse: { functionResponses } });
  }

  async function handleToolCalls(
    calls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>,
  ): Promise<void> {
    const functionResponses: Array<{
      id: string;
      name: string;
      response: { output: string };
    }> = [];

    for (const call of calls) {
      const id = call.id || `call_${Date.now()}`;
      const name = call.name || BOTROOM_ACT_TOOL.name;
      if (name === END_CALL_TOOL.name) {
        const callerAllowedEnd = call.args?.caller_allowed_end === true;
        const guard = checkEndCallAgainstLookups(backgroundLookups, callerAllowedEnd);
        if (guard.blocked) {
          functionResponses.push({ id, name, response: { output: guard.output } });
          continue;
        }
        const reason =
          typeof call.args?.reason === 'string' && call.args.reason.trim()
            ? call.args.reason.trim().slice(0, 140)
            : 'Call ended by assistant.';
        if (speaking || spokeSinceUser) {
          hangup.schedule(reason, false, speaking ? 6_000 : 400);
          continue;
        }
        functionResponses.push({ id, name, response: { output: END_CALL_ACK } });
        hangup.schedule(reason, true, 4_500);
        continue;
      }
      const { request, executeNow, statusLabel } = parseRealtimeActArgs(
        call.args ?? {},
        config.botName,
      );
      const callerTranscript = callerSpeech.current();
      if (!executeNow) {
        if (callerSpeech.duplicateBrief(callerTranscript)) {
          functionResponses.push({ id, name, response: { output: BRIEF_ALREADY_REQUESTED } });
          continue;
        }
        backgroundLookups.started(id, statusLabel);
        callbacks.onToolStatus(statusLabel);
        functionResponses.push({
          id,
          name,
          response: { output: backgroundLookupAck(statusLabel) },
        });
        runBackgroundLookup({
          queue: backgroundLookups,
          callbacks,
          call: {
            id,
            name,
            request,
            urgentSummary: statusLabel,
            ...(callerTranscript ? { callerTranscript } : {}),
          },
          isClosed: () => closed,
          offerResults: () => {
            if (!speaking) backgroundLookups.flush(true);
          },
        });
        continue;
      }
      callbacks.onToolStatus(statusLabel);
      if (!speaking) callbacks.onPhase('thinking');
      try {
        const result = await callbacks.onToolCall({
          id,
          name,
          request,
          urgentSummary: statusLabel,
          executeNow: true,
          onDeferredResult: (result) => {
            if (closed) return;
            backgroundLookups.started(id, statusLabel);
            backgroundLookups.completed(id, result);
            if (!speaking) backgroundLookups.flush(true);
          },
          ...(callerTranscript ? { callerTranscript } : {}),
        });
        functionResponses.push({ id, name, response: { output: result } });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'That action failed.';
        functionResponses.push({ id, name, response: { output: `Error: ${message}` } });
      } finally {
        if (!backgroundLookups.hasActive()) callbacks.onToolStatus(null);
      }
    }

    deliverToolResponses(functionResponses);
  }

  function connectModel(model: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!config.apiKey) {
        reject(new Error('Gemini API key is missing.'));
        return;
      }
      const url = `${GEMINI_WS_BASE}?key=${encodeURIComponent(config.apiKey)}`;
      const socket = openSocket(url);
      ws = socket;
      let settled = false;

      const setupTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.terminate();
          reject(new Error(`Gemini Live setup timed out for ${model}.`));
        }
      }, 10_000);

      socket.on('open', () => {
        if (closed) {
          socket.close();
          return;
        }
        sendJson({
          setup: {
            model: `models/${model}`,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: config.voice || 'Puck' },
                },
              },
            },
            systemInstruction: {
              parts: [{ text: config.systemPrompt }],
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [
              {
                functionDeclarations: [
                  {
                    name: BOTROOM_ACT_TOOL.name,
                    description: BOTROOM_ACT_TOOL.description,
                    parameters: BOTROOM_ACT_TOOL.parameters,
                  },
                  {
                    name: END_CALL_TOOL.name,
                    description: END_CALL_TOOL.description,
                    parameters: END_CALL_TOOL.parameters,
                  },
                ],
              },
            ],
          },
        });
      });

      socket.on('message', (raw) => {
        if (closed) return;
        let msg: GeminiServerMessage;
        try {
          const text = typeof raw === 'string' ? raw : raw.toString('utf8');
          msg = JSON.parse(text) as GeminiServerMessage;
        } catch {
          return;
        }

        if (msg.setupComplete) {
          if (!settled) {
            settled = true;
            clearTimeout(setupTimer);
            ready = true;
            callbacks.onReady({
              engine: 'gemini-live',
              model,
              voice: config.voice || 'Puck',
              inputSampleRate: CLIENT_INPUT_RATE,
              outputSampleRate: CLIENT_OUTPUT_RATE,
            });
            callbacks.onPhase('listening');
            sendJson({ realtimeInput: { text: openingPrompt(config) } });
            for (const buffered of pendingAudio.splice(0)) {
              sendAudioChunk(buffered);
            }
            resolve();
          }
          return;
        }

        if (msg.toolCall?.functionCalls?.length) {
          flushUserTranscript();
          void handleToolCalls(msg.toolCall.functionCalls);
        }

        const content = msg.serverContent;
        if (!content) return;

        if (content.interrupted) {
          speaking = false;
          spokeSinceUser = false;
          playback.clear();
          hangup.cancel();
          backgroundLookups.interrupted();
          flushAssistantTranscript();
          callbacks.onAudioClear();
          flushPendingToolResponses();
          callbacks.onPhase('listening');
        }

        if (content.inputTranscription?.text) {
          spokeSinceUser = false;
          const clean = callerSpeech.delta(content.inputTranscription.text);
          if (clean) callbacks.onUserTranscript(clean, false);
        }

        if (content.outputTranscription?.text) {
          flushUserTranscript();
          spokeSinceUser = true;
          assistantTranscriptBuffer += content.outputTranscription.text;
          callbacks.onAssistantTranscript(assistantTranscriptBuffer.trim(), false);
        }

        const parts = content.modelTurn?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            const data = part.inlineData?.data;
            if (typeof data === 'string' && data.length > 0) {
              flushUserTranscript();
              spokeSinceUser = true;
              if (!speaking) {
                speaking = true;
                callbacks.onPhase('speaking');
              }
              const audio = Buffer.from(data, 'base64');
              playback.add(audio.length);
              backgroundLookups.replyAudio();
              callbacks.onAudioOut(audio);
            }
          }
        }

        if (content.turnComplete || content.generationComplete) {
          flushUserTranscript();
          flushAssistantTranscript();
          const wasSpeaking = speaking;
          const remainingMs = playback.remainingMs();
          backgroundLookups.replyFinished({ completed: !content.interrupted, remainingMs });
          if (speaking) {
            speaking = false;
            callbacks.onAudioDone();
          }
          if (hangup.replyFinished({ spokeNow: wasSpeaking, spokeSinceUser, remainingMs })) return;
          flushPendingToolResponses();
          if (pendingToolResponses.length === 0) backgroundLookups.flush(true);
          callbacks.onPhase('listening');
        }
      });

      socket.on('error', (err) => {
        clearTimeout(setupTimer);
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error('Gemini Live connection failed.'));
        } else if (!closed) {
          callbacks.onError('Gemini Live connection interrupted.', true);
        }
      });

      socket.on('close', (code, reasonBuf) => {
        clearTimeout(setupTimer);
        clearTimers();
        const reason = reasonBuf.toString('utf8');
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `Gemini Live rejected ${model} (${code}${reason ? `: ${reason.slice(0, 140)}` : ''}).`,
            ),
          );
        } else if (!closed) {
          flushUserTranscript();
          flushAssistantTranscript();
          callbacks.onError(
            reason ? `Gemini Live closed: ${reason.slice(0, 140)}` : 'Gemini Live session ended.',
            true,
          );
        }
      });
    });
  }

  function sendAudioChunk(pcm16k: Buffer): void {
    sendJson({
      realtimeInput: {
        audio: {
          mimeType: `audio/pcm;rate=${CLIENT_INPUT_RATE}`,
          data: pcm16k.toString('base64'),
        },
      },
    });
  }

  return {
    async connect() {
      let lastError: Error = new Error('Could not connect to Gemini Live.');
      for (const model of modelOrder) {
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
      sendJson({ realtimeInput: { audioStreamEnd: true } });
      callbacks.onPhase('thinking');
    },
    bargeIn() {
      if (closed) return;
      speaking = false;
      playback.clear();
      backgroundLookups.interrupted();
      callbacks.onAudioClear();
      flushPendingToolResponses();
      callbacks.onPhase('listening');
    },
    close() {
      closed = true;
      ready = false;
      clearTimers();
      callerSpeech.reset();
      pendingToolResponses.length = 0;
      flushUserTranscript();
      flushAssistantTranscript();
      try {
        ws?.close(1000, 'call_ended');
      } catch {}
      ws = null;
    },
  };
}
