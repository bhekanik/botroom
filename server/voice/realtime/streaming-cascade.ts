import WebSocket from 'ws';
import type { Voice } from '../voice.ts';
import {
  CLIENT_INPUT_RATE,
  CLIENT_OUTPUT_RATE,
  cleanForSpeech,
  extractSpokenClause,
  pcm16ToWav,
  rmsLevelPcm16,
  type RealtimeCallbacks,
  type RealtimeDriver,
  type RealtimeSessionConfig,
  spokenOpening,
} from './protocol.ts';
import { readSpeechCredential } from './resolve-engine.ts';
import { createStreamingTtsPlayer } from './streaming-tts.ts';
import { isExplicitCallerHangup } from './caller-hangup.ts';

export type CascadeTurnRunner = (
  userText: string,
  onDeltaText: (fullSoFar: string) => void,
  signal: AbortSignal,
) => Promise<string>;

export type StreamingCascadeOptions = {
  voice: Voice;
  account: string;
  chatId?: string | null;
  botVoice?: string | null;
  config: RealtimeSessionConfig;
  callbacks: RealtimeCallbacks;
  runTurn: CascadeTurnRunner;
};

type DeepgramListenEvent = {
  type?: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: {
    alternatives?: Array<{ transcript?: string }>;
  };
};

export function createStreamingCascadeDriver(options: StreamingCascadeOptions): RealtimeDriver {
  const { voice, account, chatId, botVoice, config, callbacks, runTurn } = options;
  const sttMode = config.providerConfig.sttStream || 'auto';
  const ttsMode = config.providerConfig.ttsStream || 'auto';

  const deepgramKey = readSpeechCredential(voice, account, 'deepgram');
  const useDeepgramWs = sttMode !== 'configured' && !!deepgramKey;

  const tts = createStreamingTtsPlayer({
    voice,
    account,
    chatId,
    botVoice,
    preferred: ttsMode,
    onPcm24k: (chunk) => callbacks.onAudioOut(chunk),
  });

  let closed = false;
  let sttWs: WebSocket | null = null;
  let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  let turnAbort: AbortController | null = null;
  let turnRunning = false;
  let finalSegments: string[] = [];
  let interimSegment = '';

  let fallbackChunks: Buffer[] = [];
  let fallbackHasSpeech = false;
  let fallbackSilentMs = 0;

  function interruptActiveTurn(): void {
    if (turnAbort) {
      turnAbort.abort();
      turnAbort = null;
      turnRunning = false;
    }
    tts.clear();
    callbacks.onAudioClear();
  }

  async function greet(): Promise<void> {
    const ac = new AbortController();
    turnAbort = ac;
    turnRunning = true;
    callbacks.onPhase('speaking');
    const text =
      spokenOpening(config) ??
      (config.personName?.trim()
        ? `Hey ${config.personName.trim()}, what's up?`
        : 'Hey, what can I do for you?');
    callbacks.onAssistantTranscript(text, true);
    try {
      await tts.speakChunk(text, ac.signal);
      if (!ac.signal.aborted && !closed) callbacks.onAudioDone();
    } catch (error) {
      if (!ac.signal.aborted && !closed) {
        callbacks.onError(
          error instanceof Error ? error.message : 'Could not play the greeting.',
          false,
        );
      }
    } finally {
      if (turnAbort === ac) {
        turnAbort = null;
        turnRunning = false;
        callbacks.onPhase('listening');
      }
    }
  }

  async function executeTurn(userText: string): Promise<void> {
    const clean = userText.trim();
    if (!clean || closed) return;
    interruptActiveTurn();
    const ac = new AbortController();
    turnAbort = ac;
    turnRunning = true;

    callbacks.onUserTranscript(clean, true);
    callbacks.onPhase('thinking');

    let emittedRawLen = 0;
    let pendingSpeech = '';
    let firstClause = true;
    const queue: string[] = [];
    let speakingNow = false;
    let ttsError: string | null = null;

    let drainResolve: (() => void) | null = null;
    const drainQueue = async () => {
      if (speakingNow) return;
      speakingNow = true;
      while (queue.length > 0 && !ac.signal.aborted && !closed) {
        const clause = queue.shift()!;
        callbacks.onPhase('speaking');
        try {
          await tts.speakChunk(clause, ac.signal);
        } catch (err) {
          if (!ac.signal.aborted && !closed) {
            ttsError = err instanceof Error ? err.message : 'Streaming TTS failed.';
            break;
          }
        }
      }
      speakingNow = false;
      drainResolve?.();
      drainResolve = null;
    };

    const enqueueSpeech = (clause: string) => {
      const spoken = cleanForSpeech(clause);
      if (!spoken) return;
      queue.push(spoken);
      void drainQueue();
    };

    try {
      const finalReply = await runTurn(
        clean,
        (fullSoFar) => {
          if (ac.signal.aborted || closed) return;
          const delta = fullSoFar.slice(emittedRawLen);
          if (!delta) return;
          emittedRawLen = fullSoFar.length;
          pendingSpeech += delta;
          callbacks.onAssistantTranscript(fullSoFar, false);
          while (true) {
            const extracted = extractSpokenClause(pendingSpeech, firstClause);
            if (!extracted) break;
            firstClause = false;
            pendingSpeech = extracted.rest;
            enqueueSpeech(extracted.chunk);
          }
        },
        ac.signal,
      );

      if (!ac.signal.aborted && !closed) {
        const remaining = finalReply.slice(emittedRawLen);
        if (remaining) pendingSpeech += remaining;
        if (pendingSpeech.trim()) {
          enqueueSpeech(pendingSpeech.trim());
          pendingSpeech = '';
        }
        while ((speakingNow || queue.length > 0) && !ac.signal.aborted && !closed) {
          await new Promise<void>((resolve) => {
            drainResolve = resolve;
            if (!speakingNow && queue.length === 0) resolve();
          });
        }
        if (finalReply.trim()) callbacks.onAssistantTranscript(finalReply.trim(), true);
        if (ttsError) callbacks.onError(ttsError, false);
        else callbacks.onTurnSpoken?.(ac.signal);
        callbacks.onAudioDone();
        if (isExplicitCallerHangup(clean)) {
          callbacks.onEndCall?.('Caller asked to end the call.');
          return;
        }
        callbacks.onPhase('listening');
      }
    } catch (error) {
      if (!ac.signal.aborted && !closed) {
        callbacks.onError(
          error instanceof Error ? error.message : 'Could not complete voice reply.',
          false,
        );
        callbacks.onPhase('listening');
      }
    } finally {
      if (turnAbort === ac) {
        turnAbort = null;
        turnRunning = false;
      }
    }
  }

  function commitDeepgramUtterance(): void {
    const combined = [...finalSegments, interimSegment].join(' ').trim();
    finalSegments = [];
    interimSegment = '';
    if (combined) void executeTurn(combined);
  }

  async function commitFallbackUtterance(): Promise<void> {
    if (fallbackChunks.length === 0) return;
    const pcm = Buffer.concat(fallbackChunks);
    fallbackChunks = [];
    fallbackHasSpeech = false;
    fallbackSilentMs = 0;
    if (pcm.length < CLIENT_INPUT_RATE) return;
    callbacks.onPhase('thinking');
    try {
      const wav = pcm16ToWav(pcm, CLIENT_INPUT_RATE, 1);
      const wavBuf = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength) as Buffer<ArrayBuffer>;
      const result = await voice.transcribe(account, {
        chatId: chatId ?? null,
        bytes: wavBuf,
        type: 'audio/wav',
      });
      if ('text' in result && result.text.trim()) {
        await executeTurn(result.text.trim());
      } else {
        callbacks.onPhase('listening');
      }
    } catch (error) {
      callbacks.onError(
        error instanceof Error ? error.message : 'Could not transcribe audio.',
        false,
      );
      callbacks.onPhase('listening');
    }
  }

  function connectDeepgramStt(): Promise<void> {
    return new Promise((resolve, reject) => {
      const params = new URLSearchParams({
        model: 'nova-3',
        encoding: 'linear16',
        sample_rate: String(CLIENT_INPUT_RATE),
        channels: '1',
        interim_results: 'true',
        endpointing: '350',
        utterance_end_ms: '1000',
        smart_format: 'true',
      });
      if (config.language && config.language !== 'auto') {
        params.set('language', config.language.split('-')[0]!);
      }
      const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, {
        headers: { Authorization: `Token ${deepgramKey}` },
      });
      sttWs = ws;
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.terminate();
          reject(new Error('Deepgram live STT connection timed out.'));
        }
      }, 8000);

      ws.on('open', () => {
        clearTimeout(timer);
        if (closed) {
          ws.close();
          return;
        }
        settled = true;
        keepAliveTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'KeepAlive' }));
          }
        }, 8000);
        resolve();
      });

      ws.on('message', (raw) => {
        if (closed) return;
        let msg: DeepgramListenEvent;
        try {
          msg = JSON.parse(raw.toString('utf8')) as DeepgramListenEvent;
        } catch {
          return;
        }
        if (msg.type === 'UtteranceEnd') {
          commitDeepgramUtterance();
          return;
        }
        if (msg.type !== 'Results') return;
        const transcript = msg.channel?.alternatives?.[0]?.transcript?.trim() ?? '';
        if (transcript) {
          if (turnRunning) interruptActiveTurn();
          if (msg.is_final) {
            finalSegments.push(transcript);
            interimSegment = '';
          } else {
            interimSegment = transcript;
          }
          const preview = [...finalSegments, interimSegment].join(' ').trim();
          if (preview) callbacks.onUserTranscript(preview, false);
        }
        if (msg.speech_final) {
          commitDeepgramUtterance();
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error('Deepgram live STT failed.'));
        }
      });

      ws.on('close', () => {
        clearTimeout(timer);
        if (keepAliveTimer) {
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
      });
    });
  }

  return {
    async connect() {
      let sttLabel = 'batch-stt';
      if (useDeepgramWs) {
        try {
          await connectDeepgramStt();
          sttLabel = 'deepgram-nova-3-ws';
        } catch {
          sttWs = null;
        }
      }
      callbacks.onReady({
        engine: 'call-cascade',
        model: `${sttLabel} + ${tts.backend}`,
        voice: botVoice || config.voice || 'aura-2-thalia-en',
        inputSampleRate: CLIENT_INPUT_RATE,
        outputSampleRate: CLIENT_OUTPUT_RATE,
      });
      void greet();
    },
    sendAudio(pcm16k) {
      if (closed || pcm16k.length === 0) return;
      if (sttWs && sttWs.readyState === WebSocket.OPEN) {
        sttWs.send(pcm16k);
        return;
      }
      const level = rmsLevelPcm16(pcm16k);
      const chunkMs = (pcm16k.length / 2 / CLIENT_INPUT_RATE) * 1000;
      if (level >= 0.03) {
        if (turnRunning) interruptActiveTurn();
        fallbackHasSpeech = true;
        fallbackSilentMs = 0;
        fallbackChunks.push(pcm16k);
      } else if (fallbackHasSpeech) {
        fallbackChunks.push(pcm16k);
        fallbackSilentMs += chunkMs;
        if (fallbackSilentMs >= 750) {
          void commitFallbackUtterance();
        }
      }
    },
    commit() {
      if (closed) return;
      if (sttWs && sttWs.readyState === WebSocket.OPEN) {
        commitDeepgramUtterance();
      } else {
        void commitFallbackUtterance();
      }
    },
    bargeIn() {
      if (closed) return;
      interruptActiveTurn();
      callbacks.onPhase('listening');
    },
    close() {
      closed = true;
      interruptActiveTurn();
      tts.close();
      if (keepAliveTimer) {
        clearInterval(keepAliveTimer);
        keepAliveTimer = null;
      }
      try {
        if (sttWs && sttWs.readyState === WebSocket.OPEN) {
          sttWs.send(JSON.stringify({ type: 'CloseStream' }));
        }
        sttWs?.close();
      } catch {}
      sttWs = null;
    },
  };
}
