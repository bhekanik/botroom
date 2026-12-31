import { decode, encode } from '@msgpack/msgpack';
import WebSocket from 'ws';
import {
  CLIENT_INPUT_RATE,
  CLIENT_OUTPUT_RATE,
  type RealtimeCallbacks,
  type RealtimeDriver,
  type RealtimeSessionConfig,
  spokenOpening,
} from './protocol.ts';
import { isExplicitCallerHangup } from './caller-hangup.ts';

export type FishRunTurn = (
  promptText: string,
  onDeltaText: (fullSoFar: string) => void,
  signal: AbortSignal,
) => Promise<string>;

const FISH_DUPLEX_URL = 'wss://api.fish.audio/v1/duplex/converse';
const FRAME_MS = 20;
const FRAME_BYTES = (CLIENT_INPUT_RATE / 1000) * FRAME_MS * 2;
const QUEUED_AUDIO_MAX_BYTES = CLIENT_INPUT_RATE * 2 * 4;
const MAX_TEXT_BYTES = 4096;
const SETUP_TIMEOUT_MS = 10_000;
const FISH_LANGUAGES = new Set(['en', 'zh', 'ja', 'es', 'pt', 'fr', 'de', 'ko']);

type FishAudioEvent = {
  type?: string;
  seq?: number;
  code?: string;
  message?: string;
  recoverable?: boolean;
  turn_id?: string;
  text?: string;
  kind?: string;
  reply_id?: string;
  status?: string;
  heard_text?: string;
  by?: string;
  final?: boolean;
  data?: Uint8Array | ArrayBuffer;
};

type FishReply = {
  text: string;
  spoken: string;
  finalSent: boolean;
  interrupted: boolean;
  turn: AbortSignal | null;
};

type PendingTurn = {
  replyId: string;
  controller: AbortController;
  firstFrameSent: boolean;
};

export function fishLanguage(language: string): string {
  const base = String(language || '')
    .trim()
    .toLowerCase()
    .split('-')[0]!;
  return FISH_LANGUAGES.has(base) ? base : 'en';
}

function textChunks(text: string): string[] {
  const chunks: string[] = [];
  let current = '';
  let bytes = 0;
  for (const character of text) {
    const size = Buffer.byteLength(character);
    if (bytes + size > MAX_TEXT_BYTES && current) {
      chunks.push(current);
      current = '';
      bytes = 0;
    }
    current += character;
    bytes += size;
  }
  if (current) chunks.push(current);
  return chunks;
}

function upgradeProblem(status: number): string | null {
  if (status === 401 || status === 403) return 'Fish Audio didn’t accept your key.';
  if (status === 402) return 'Fish Audio says your account is out of credit.';
  if (status === 429) return 'Fish Audio is at its session limit. Try again in a moment.';
  return null;
}

function closeProblem(code: number, reason: string): string {
  if (code === 4408) return 'Fish Audio closed the call after a quiet spell.';
  if (code === 4413) return 'Fish Audio ended the call at its 30-minute session limit.';
  if (code === 4429) return 'Fish Audio is at its session limit. Try again in a moment.';
  if (code === 4500) return 'Fish Audio had an internal failure. Try again.';
  if (reason.trim()) return `Fish Audio closed the call: ${reason.trim().slice(0, 140)}`;
  return 'Fish Audio ended the call.';
}

export function createFishDuplexDriver(
  config: RealtimeSessionConfig,
  callbacks: RealtimeCallbacks,
  runTurn: FishRunTurn,
  openSocket: (url: string) => WebSocket = (url) =>
    new WebSocket(url, { headers: { Authorization: `Bearer ${config.apiKey ?? ''}` } }),
): RealtimeDriver {
  let socket: WebSocket | null = null;
  let closed = false;
  let ready = false;
  let speaking = false;
  let pendingHangupReplyId: string | null = null;
  let pump: ReturnType<typeof setInterval> | null = null;
  let currentTurn: PendingTurn | null = null;
  const replies = new Map<string, FishReply>();
  const queued: Buffer[] = [];
  let queuedBytes = 0;

  const send = (payload: Record<string, unknown>): void => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(Buffer.from(encode(payload)));
    } catch {}
  };

  const replyFor = (replyId: string): FishReply => {
    let reply = replies.get(replyId);
    if (!reply) {
      reply = { text: '', spoken: '', finalSent: false, interrupted: false, turn: null };
      replies.set(replyId, reply);
      if (replies.size > 8) {
        const oldest = replies.keys().next().value;
        if (oldest && oldest !== replyId) replies.delete(oldest);
      }
    }
    return reply;
  };

  const sendText = (
    replyId: string,
    text: string,
    options: { forTurn?: string | null; last?: boolean } = {},
  ): void => {
    for (const chunk of textChunks(text)) {
      send({
        type: 'reply.text',
        reply_id: replyId,
        text: chunk,
        ...(options.forTurn ? { for: options.forTurn } : {}),
      });
    }
    if (options.last) send({ type: 'reply.text', reply_id: replyId, text: '', last: true });
    if (!options.last) replyFor(replyId).text += text;
  };

  const greet = (): void => {
    const replyId = `r-greet-${Date.now()}`;
    const text =
      spokenOpening(config) ||
      (config.personName?.trim()
        ? `Hey ${config.personName.trim()}, what's up?`
        : 'Hey, what can I do for you?');
    const reply = replyFor(replyId);
    reply.text = text;
    sendText(replyId, text, { last: true });
    callbacks.onAssistantTranscript(text, true);
    reply.finalSent = true;
  };

  const startPump = (): void => {
    if (pump) return;
    pump = setInterval(() => {
      if (closed || !ready) return;
      const frame = Buffer.alloc(FRAME_BYTES);
      let filled = 0;
      while (filled < FRAME_BYTES && queued.length > 0) {
        const head = queued[0]!;
        const take = Math.min(head.length, FRAME_BYTES - filled);
        head.copy(frame, filled, 0, take);
        filled += take;
        if (take === head.length) queued.shift();
        else queued[0] = head.subarray(take);
      }
      queuedBytes = Math.max(0, queuedBytes - filled);
      send({ type: 'audio', data: frame });
    }, FRAME_MS);
  };

  const stopPump = (): void => {
    if (pump) clearInterval(pump);
    pump = null;
  };

  const pushAudio = (pcm: Buffer): void => {
    if (pcm.length === 0) return;
    queued.push(pcm);
    queuedBytes += pcm.length;
    while (queuedBytes > QUEUED_AUDIO_MAX_BYTES && queued.length > 1) {
      queuedBytes -= queued.shift()!.length;
    }
  };

  const finishReply = (replyId: string): void => {
    const reply = replies.get(replyId);
    if (!reply || reply.finalSent) return;
    const finalText = (reply.spoken || reply.text).trim();
    reply.finalSent = true;
    if (finalText) callbacks.onAssistantTranscript(finalText, true);
  };

  const cancelTurn = (): void => {
    const turn = currentTurn;
    if (!turn) return;
    turn.controller.abort();
    if (pendingHangupReplyId === turn.replyId) pendingHangupReplyId = null;
    const reply = replies.get(turn.replyId);
    if (reply) reply.interrupted = true;
    send({ type: 'reply.cancel', reply_id: turn.replyId });
    currentTurn = null;
    speaking = false;
    callbacks.onAudioClear();
  };

  const startTurn = async (text: string, turnId: string): Promise<void> => {
    if (currentTurn) cancelTurn();
    const turn: PendingTurn = {
      replyId: `r-${turnId}`,
      controller: new AbortController(),
      firstFrameSent: false,
    };
    pendingHangupReplyId = isExplicitCallerHangup(text) ? turn.replyId : null;
    currentTurn = turn;
    const reply = replyFor(turn.replyId);
    reply.turn = turn.controller.signal;
    callbacks.onPhase('thinking');

    const onDelta = (fullSoFar: string): void => {
      if (closed || reply.interrupted) return;
      const next = fullSoFar.slice(reply.spoken.length);
      if (!next) return;
      reply.spoken = fullSoFar;
      sendText(turn.replyId, next, {
        forTurn: turn.firstFrameSent ? null : turnId,
      });
      turn.firstFrameSent = true;
      callbacks.onAssistantTranscript(fullSoFar, false);
    };

    try {
      const answer = await runTurn(text, onDelta, turn.controller.signal);
      if (closed || reply.interrupted) return;
      if (answer) {
        if (answer.startsWith(reply.spoken)) {
          const rest = answer.slice(reply.spoken.length);
          if (rest) onDelta(answer);
        } else {
          const prefix = reply.spoken ? '\n' : '';
          reply.spoken = reply.spoken ? `${reply.spoken}\n${answer}` : answer;
          sendText(turn.replyId, `${prefix}${answer}`, {
            forTurn: turn.firstFrameSent ? null : turnId,
          });
          turn.firstFrameSent = true;
          callbacks.onAssistantTranscript(reply.spoken, false);
        }
      }
      reply.text = answer;
      send({ type: 'reply.text', reply_id: turn.replyId, text: '', last: true });
    } catch (error) {
      if (closed || reply.interrupted) return;
      callbacks.onError(error instanceof Error ? error.message : 'That request failed.', false);
      send({ type: 'reply.text', reply_id: turn.replyId, text: '', last: true });
      callbacks.onPhase('listening');
    } finally {
      if (currentTurn === turn) currentTurn = null;
    }
  };

  const handleEvent = (event: FishAudioEvent): void => {
    const type = event.type ?? '';
    if (type === 'session.started') {
      ready = true;
      callbacks.onReady({
        engine: 'fish-live',
        model: 'live-3',
        voice: config.voice,
        inputSampleRate: CLIENT_INPUT_RATE,
        outputSampleRate: CLIENT_OUTPUT_RATE,
      });
      callbacks.onPhase('listening');
      startPump();
      greet();
      return;
    }
    if (type === 'audio' && event.data) {
      if (!speaking) {
        speaking = true;
        callbacks.onPhase('speaking');
      }
      callbacks.onAudioOut(Buffer.from(event.data as Uint8Array));
      return;
    }
    if (type === 'reply.started') {
      if (!speaking) {
        speaking = true;
        callbacks.onPhase('speaking');
      }
      return;
    }
    if (type === 'turn.interim' && event.text) {
      callbacks.onUserTranscript(event.text, false);
      return;
    }
    if (type === 'turn.committed') {
      if (!event.text?.trim() || event.kind === 'aside') return;
      callbacks.onUserTranscript(event.text.trim(), true);
      void startTurn(event.text.trim(), event.turn_id || `t-${event.seq ?? Date.now()}`);
      return;
    }
    if (type === 'turn.dropped') return;
    if (type === 'reply.interrupted') {
      if (event.final) return;
      const reply = event.reply_id ? replies.get(event.reply_id) : undefined;
      if (reply) reply.interrupted = true;
      if (!event.reply_id || pendingHangupReplyId === event.reply_id) pendingHangupReplyId = null;
      if (currentTurn && (!event.reply_id || currentTurn.replyId === event.reply_id)) {
        currentTurn.controller.abort();
        currentTurn = null;
      }
      speaking = false;
      callbacks.onAudioClear();
      return;
    }
    if (type === 'reply.done') {
      const replyId = event.reply_id ?? '';
      const reply = replyId ? replyFor(replyId) : null;
      if (reply) reply.spoken = (event.heard_text ?? reply.spoken).trim();
      if (speaking) {
        speaking = false;
        callbacks.onAudioDone();
      }
      if (replyId) finishReply(replyId);
      const interrupted = reply?.interrupted === true || event.status === 'interrupted';
      if (!interrupted && reply?.turn) callbacks.onTurnSpoken?.(reply.turn);
      const hangup = replyId !== '' && pendingHangupReplyId === replyId;
      if (hangup) pendingHangupReplyId = null;
      if (hangup && !interrupted) {
        callbacks.onEndCall?.('Caller asked to end the call.');
        return;
      }
      callbacks.onPhase(currentTurn ? 'thinking' : 'listening');
      return;
    }
    if (type === 'error' && ready) {
      callbacks.onError(event.message || 'Fish Audio reported an error.', !event.recoverable);
    }
  };

  function connectSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!config.apiKey) {
        reject(new Error('Fish Audio API key is missing.'));
        return;
      }
      const opened = openSocket(FISH_DUPLEX_URL);
      socket = opened;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          opened.terminate();
        } catch {}
        reject(new Error('Fish Audio setup timed out.'));
      }, SETUP_TIMEOUT_MS);

      opened.on('unexpected-response', (_request, response) => {
        const message = upgradeProblem(response.statusCode) ?? 'Fish Audio refused the connection.';
        try {
          response.resume();
        } catch {}
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(message));
      });

      opened.on('open', () => {
        if (closed) {
          opened.close();
          return;
        }
        send({
          type: 'session.start',
          voice: { reference_id: config.providerConfig.voiceId || config.voice },
          language: fishLanguage(config.language),
          audio: {
            encoding: 'pcm_s16le',
            sample_rate: CLIENT_INPUT_RATE,
            output_sample_rate: CLIENT_OUTPUT_RATE,
            noise_cancellation: false,
          },
          turns: { eager: false, interim: true },
          own_speech: 'natural',
          playback: { delay_ms: 250 },
          session_ending: true,
        });
      });

      opened.on('message', (raw) => {
        if (closed) return;
        let event: FishAudioEvent;
        try {
          event = decode(
            raw instanceof Buffer ? raw : Buffer.from(raw as ArrayBuffer),
          ) as FishAudioEvent;
        } catch {
          return;
        }
        if (!event || typeof event !== 'object') return;
        if (event.type === 'session.started' && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
        handleEvent(event);
      });

      opened.on('error', (error) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(error instanceof Error ? error : new Error('Fish Audio connection failed.'));
        } else if (!closed) {
          callbacks.onError('Fish Audio connection interrupted.', true);
        }
      });

      opened.on('close', (code, reason) => {
        clearTimeout(timer);
        stopPump();
        if (!settled) {
          settled = true;
          reject(new Error(closeProblem(code, reason.toString('utf8'))));
          return;
        }
        if (closed) return;
        callbacks.onError(closeProblem(code, reason.toString('utf8')), true);
      });
    });
  }

  return {
    async connect() {
      await connectSocket();
    },
    sendAudio(pcm16k) {
      if (closed || pcm16k.length === 0) return;
      pushAudio(pcm16k);
    },
    commit() {},
    bargeIn() {
      if (closed) return;
      cancelTurn();
      callbacks.onPhase('listening');
    },
    close() {
      closed = true;
      ready = false;
      stopPump();
      currentTurn?.controller.abort();
      currentTurn = null;
      try {
        socket?.close(1000, 'call_ended');
      } catch {}
      socket = null;
    },
  };
}
