import WebSocket from 'ws';
import {
  BOTROOM_ACT_TOOL,
  CLIENT_INPUT_RATE,
  CLIENT_OUTPUT_RATE,
  END_CALL_TOOL,
  openingPrompt,
  resamplePcm16,
  type RealtimeCallbacks,
  type RealtimeDriver,
  type RealtimeSessionConfig,
} from './protocol.ts';
import {
  buildOpenAiCompatibleSessionUpdate,
  fishRealtimeCloseProblem,
  fishRealtimeUpgradeProblem,
  resolveOpenAiCompatibleProvider,
  type RealtimeProviderVariant,
  type RealtimeServerEvent,
} from './openai-session.ts';
import { createToolWaitGate } from './tool-wait-gate.ts';
import { createCallerTranscriptTracker } from './caller-transcript.ts';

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
  let spokeSinceUser = false;
  const callerSpeech = createCallerTranscriptTracker();
  let assistantTranscript = '';
  let hangupReason: string | null = null;
  let awaitingGoodbyeSpeech = false;
  let hangupTriggered = false;
  let hangupTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingToolFlushTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingToolOutputs: Array<{ callId: string; output: string }> = [];
  const pendingAudio: Buffer[] = [];

  const { isGrok, isFish, providerName, missingKeyMessage, wsBase, uniqueModels } =
    resolveOpenAiCompatibleProvider(variant, config.model);
  const toolWaitGate = createToolWaitGate(isFish);

  function sendJson(payload: unknown): void {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function clearTimers(): void {
    if (hangupTimer) clearTimeout(hangupTimer);
    hangupTimer = null;
    if (pendingToolFlushTimer) clearTimeout(pendingToolFlushTimer);
    pendingToolFlushTimer = null;
    callerSpeech.reset();
  }

  function flushAssistantTranscript(): void {
    const text = assistantTranscript.trim();
    assistantTranscript = '';
    if (text) callbacks.onAssistantTranscript(text, true);
  }

  function triggerHangup(): void {
    if (closed || hangupTriggered) return;
    hangupTriggered = true;
    if (hangupTimer) clearTimeout(hangupTimer);
    hangupTimer = null;
    const reason = hangupReason ?? undefined;
    hangupReason = null;
    callbacks.onEndCall?.(reason);
  }

  function sendToolOutputNow(callId: string, output: string): void {
    if (closed) return;
    sendJson({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: callId,
        output,
      },
    });
  }

  function flushPendingToolOutputs(): void {
    if (pendingToolFlushTimer) clearTimeout(pendingToolFlushTimer);
    pendingToolFlushTimer = null;
    if (closed || pendingToolOutputs.length === 0) return;
    const queued = pendingToolOutputs.splice(0);
    for (const item of queued) {
      sendToolOutputNow(item.callId, item.output);
    }
    if (!isFish) sendJson({ type: 'response.create' });
  }

  function deliverToolOutput(callId: string, output: string): void {
    if (closed) return;
    if (speaking) {
      pendingToolOutputs.push({ callId, output });
      if (!pendingToolFlushTimer) {
        pendingToolFlushTimer = setTimeout(() => {
          pendingToolFlushTimer = null;
          flushPendingToolOutputs();
        }, 6_000);
        pendingToolFlushTimer.unref?.();
      }
      return;
    }
    sendToolOutputNow(callId, output);
    if (!isFish) sendJson({ type: 'response.create' });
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

    if (name === END_CALL_TOOL.name) {
      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 140)
          : 'Call ended by assistant.';
      hangupReason = reason;
      if (speaking || spokeSinceUser) {
        awaitingGoodbyeSpeech = false;
        if (!speaking) {
          hangupTimer = setTimeout(() => triggerHangup(), 400);
          hangupTimer.unref?.();
        } else {
          hangupTimer = setTimeout(() => triggerHangup(), 6_000);
          hangupTimer.unref?.();
        }
        return;
      }
      awaitingGoodbyeSpeech = true;
      sendToolOutputNow(
        id,
        JSON.stringify({
          ok: true,
          status: 'ending_call',
          instruction: 'Say one brief goodbye now. The call will end once you finish speaking.',
        }),
      );
      if (!isFish) sendJson({ type: 'response.create' });
      hangupTimer = setTimeout(() => triggerHangup(), 4_500);
      hangupTimer.unref?.();
      return;
    }

    const request =
      typeof parsed.request === 'string' && parsed.request.trim()
        ? parsed.request.trim()
        : JSON.stringify(parsed);
    const statusLabel =
      typeof parsed.status_label === 'string' && parsed.status_label.trim()
        ? parsed.status_label.trim()
        : `Working with ${config.botName}`;

    toolWaitGate.toolStarted(speaking);
    callbacks.onToolStatus(statusLabel);
    if (!speaking) callbacks.onPhase('thinking');
    await callerSpeech.waitForFinal(900, () => closed);
    if (closed) {
      if (toolWaitGate.toolFinished()) callbacks.onToolStatus(null);
      return;
    }
    const callerTranscript = callerSpeech.current();
    let output: string;
    try {
      output = await callbacks.onToolCall({
        id,
        name,
        request,
        urgentSummary: statusLabel,
        ...(callerTranscript ? { callerTranscript } : {}),
      });
    } catch (error) {
      output = `Error: ${error instanceof Error ? error.message : 'Action failed.'}`;
    } finally {
      if (toolWaitGate.toolFinished()) callbacks.onToolStatus(null);
    }

    if (closed) return;
    deliverToolOutput(id, output);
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
        reject(new Error(missingKeyMessage));
        return;
      }
      const url = `${wsBase}?model=${encodeURIComponent(model)}`;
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
        sendJson(buildOpenAiCompatibleSessionUpdate(variant, config, model));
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

        if (type === 'response.created') {
          toolWaitGate.responseCreated();
          return;
        }

        if (type === 'input_audio_buffer.speech_started') {
          callerSpeech.speechStarted();
          spokeSinceUser = false;
          toolWaitGate.resetOnBargeIn();
          if (speaking) {
            speaking = false;
            flushAssistantTranscript();
            callbacks.onAudioClear();
            flushPendingToolOutputs();
          }
          callbacks.onPhase('listening');
          return;
        }

        if (type === 'input_audio_buffer.speech_stopped') {
          spokeSinceUser = false;
          callbacks.onPhase('thinking');
          return;
        }

        if (type === 'conversation.item.input_audio_transcription.delta' && event.delta) {
          const clean = callerSpeech.delta(event.delta);
          if (clean) callbacks.onUserTranscript(clean, false);
          return;
        }

        if (type === 'conversation.item.input_audio_transcription.completed' && event.transcript) {
          const text = callerSpeech.completed(event.transcript);
          if (text) callbacks.onUserTranscript(text, true);
          return;
        }

        if (
          (type === 'response.output_audio.delta' || type === 'response.audio.delta') &&
          event.delta
        ) {
          if (!toolWaitGate.allowOutput()) return;
          spokeSinceUser = true;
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
          if (!toolWaitGate.allowOutput()) return;
          spokeSinceUser = true;
          assistantTranscript += event.delta;
          callbacks.onAssistantTranscript(assistantTranscript.trim(), false);
          return;
        }

        if (
          type === 'response.output_audio.done' ||
          type === 'response.audio.done' ||
          type === 'response.done'
        ) {
          if (type === 'response.done' && event.response?.status === 'failed') {
            const detail =
              event.response.status_details?.error?.message?.trim() ||
              `${providerName} could not complete that reply.`;
            callbacks.onError(detail, false);
          }
          const { suppressed } = toolWaitGate.finishResponse();
          if (suppressed) {
            flushPendingToolOutputs();
            callbacks.onPhase(toolWaitGate.hasActiveTool() ? 'thinking' : 'listening');
            return;
          }
          flushAssistantTranscript();
          const wasSpeaking = speaking;
          if (speaking) {
            speaking = false;
            callbacks.onAudioDone();
          }
          if (
            hangupReason !== null &&
            (wasSpeaking || (!awaitingGoodbyeSpeech && spokeSinceUser))
          ) {
            triggerHangup();
            return;
          }
          flushPendingToolOutputs();
          callbacks.onPhase(toolWaitGate.hasActiveTool() ? 'thinking' : 'listening');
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
        clearTimers();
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
      toolWaitGate.resetOnBargeIn();
      sendJson({ type: 'response.cancel' });
      callbacks.onAudioClear();
      flushPendingToolOutputs();
      callbacks.onPhase('listening');
    },
    close() {
      closed = true;
      ready = false;
      toolWaitGate.resetAll();
      clearTimers();
      pendingToolOutputs.length = 0;
      flushAssistantTranscript();
      try {
        ws?.close(1000, 'call_ended');
      } catch {}
      ws = null;
    },
  };
}
