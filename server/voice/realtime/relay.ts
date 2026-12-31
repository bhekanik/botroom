import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  callSystemPrompt,
  CLIENT_INPUT_RATE,
  type OpeningKind,
  resamplePcm16,
  type RealtimeCallbacks,
  type RealtimeDriver,
  type RealtimeSessionConfig,
} from './protocol.ts';
import { createGeminiLiveDriver } from './gemini-live.ts';
import { createFishDuplexDriver } from './fish-duplex.ts';
import { createOpenAiCompatibleRealtimeDriver } from './openai-realtime.ts';
import { createStreamingCascadeDriver } from './streaming-cascade.ts';
import { resolveCallEngineChain, type ResolvedCallEngine } from './resolve-engine.ts';
import { collectRecentCallContext } from './background-lookups.ts';
import { createRelayTurnRunner, waitForLiveAction } from './relay-turn.ts';
import {
  buildVoiceSystemPrompt,
  buildVoiceToolPrompt,
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  resolveScheduledOpening,
  TOOL_TIMEOUT_HANDOFF,
  type RealtimeVoiceRuntime,
} from './call-context.ts';

export type { RealtimeVoiceRuntime } from './call-context.ts';

type ClientControlMessage = {
  type?: string;
  inputSampleRate?: number;
  engine?: string;
  muted?: boolean;
};

export type CreateRealtimeDriver = (
  resolved: ResolvedCallEngine,
  config: RealtimeSessionConfig,
  callbacks: RealtimeCallbacks,
  runTurn: RunBotroomTurn,
) => RealtimeDriver;

type RunBotroomTurn = (
  promptText: string,
  onDeltaText: (fullSoFar: string) => void,
  signal: AbortSignal,
) => Promise<string>;

const EARLY_AUDIO_MAX_BYTES = CLIENT_INPUT_RATE * 2 * 10;

type ActiveSession = {
  context: string;
  client: WebSocket;
  close: (code?: number, reason?: string) => void;
};

export class RealtimeVoiceRelay {
  private server = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
  });
  private active = new Set<ActiveSession>();
  private runtime: RealtimeVoiceRuntime;
  private createDriverOverride: CreateRealtimeDriver | null;
  private hangupDelayMs: number;
  private toolTimeoutMs: number;

  constructor(
    runtime: RealtimeVoiceRuntime,
    options: {
      createDriver?: CreateRealtimeDriver;
      hangupDelayMs?: number;
      toolTimeoutMs?: number;
    } = {},
  ) {
    this.runtime = runtime;
    this.createDriverOverride = options.createDriver ?? null;
    this.hangupDelayMs = options.hangupDelayMs ?? 1200;
    this.toolTimeoutMs = options.toolTimeoutMs ?? DEFAULT_TOOL_CALL_TIMEOUT_MS;
  }

  connect(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    params: {
      account: string;
      context: string;
      chatId: string;
      engineOverride?: string | null;
    },
  ): void {
    this.server.handleUpgrade(req, socket, head, (client) => {
      void this.runSession(client, params);
    });
  }

  private async runSession(
    client: WebSocket,
    params: {
      account: string;
      context: string;
      chatId: string;
      engineOverride?: string | null;
    },
  ): Promise<void> {
    const voice = this.runtime.voice;
    if (!voice) {
      client.close(1011, 'Voice is not available on this server.');
      return;
    }
    const botId = this.runtime.store.chat(params.chatId)?.botId;
    if (!botId) {
      client.close(1008, 'This conversation no longer exists.');
      return;
    }

    let driver: RealtimeDriver | null = null;
    let closed = false;
    let muted = false;
    let clientInputRate = CLIENT_INPUT_RATE;
    let activeEngine = 'call-cascade';
    let resolvedBotName = 'Assistant';
    let resolvedPersonName: string | null = null;
    let openingText: string | undefined;
    let activeCallId: string | null = null;
    let transcriptSaved = false;
    let hangupCloseTimer: ReturnType<typeof setTimeout> | null = null;
    const startedAt = Date.now();
    const transcriptTurns: Array<{ role: 'user' | 'assistant'; text: string; at: number }> = [];
    const liveActions = new Map<string, string>();
    const inflightLookups = new Map<string, string>();
    const earlyAudio: Buffer[] = [];
    let earlyAudioBytes = 0;
    const toolCalls = new Set<AbortController>();

    const saveTranscriptOnce = () => {
      if (transcriptSaved) return;
      transcriptSaved = true;
      if (transcriptTurns.length === 0) return;
      const endedAt = Date.now();
      let savedCallId: string | null = activeCallId;
      try {
        const persisted = this.runtime.calls?.saveTranscript?.({
          account: params.account,
          callId: activeCallId,
          botId,
          botName: resolvedBotName,
          chatId: params.chatId,
          engine: activeEngine,
          startedAt,
          endedAt,
          turns: transcriptTurns,
        });
        if (typeof persisted === 'string' && persisted.trim()) savedCallId = persisted;
      } catch {}
      if (
        this.runtime.postCallSummary &&
        transcriptTurns.some((turn) => turn.role === 'user' && turn.text.trim().length > 0)
      ) {
        const durationSec = Math.max(1, Math.round((endedAt - startedAt) / 1000));
        void this.runtime
          .postCallSummary({
            deskChatId: params.chatId,
            account: params.account,
            callId: savedCallId ?? randomUUID(),
            botId,
            botName: resolvedBotName,
            personName: resolvedPersonName,
            durationSec,
            opening: openingText ?? null,
            liveActions: [...liveActions.values()],
            unresolvedLookups: [...inflightLookups.values()],
            turns: [...transcriptTurns],
          })
          .catch(() => {});
      }
    };

    const sendJson = (payload: Record<string, unknown>) => {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(JSON.stringify(payload));
        } catch {}
      }
    };

    const sendPcm = (pcm24k: Buffer) => {
      if (client.readyState === WebSocket.OPEN && pcm24k.length > 0) {
        try {
          client.send(pcm24k, { binary: true });
        } catch {}
      }
    };

    const session: ActiveSession = {
      context: params.context,
      client,
      close: (code = 1000, reason = 'Voice call ended.') => {
        if (closed) return;
        closed = true;
        if (hangupCloseTimer) clearTimeout(hangupCloseTimer);
        hangupCloseTimer = null;
        this.active.delete(session);
        for (const call of toolCalls) call.abort();
        toolCalls.clear();
        earlyAudio.length = 0;
        try {
          driver?.close();
        } catch {}
        driver = null;
        saveTranscriptOnce();
        try {
          if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
            client.close(code, reason);
          }
        } catch {}
      },
    };
    this.active.add(session);

    client.on('close', () => session.close());
    client.on('error', () => session.close(1011, 'Client socket error.'));

    const toInputRate = (buf: Buffer) =>
      clientInputRate === CLIENT_INPUT_RATE
        ? buf
        : resamplePcm16(buf, clientInputRate, CLIENT_INPUT_RATE);

    client.on('message', (raw, isBinary) => {
      if (closed) return;
      if (isBinary) {
        if (muted) return;
        const pcm16k = toInputRate(Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer));
        if (driver) {
          driver.sendAudio(pcm16k);
          return;
        }
        earlyAudio.push(pcm16k);
        earlyAudioBytes += pcm16k.length;
        while (earlyAudioBytes > EARLY_AUDIO_MAX_BYTES && earlyAudio.length > 1) {
          earlyAudioBytes -= earlyAudio.shift()!.length;
        }
        return;
      }
      let msg: ClientControlMessage;
      try {
        msg = JSON.parse(raw.toString('utf8')) as ClientControlMessage;
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        if (
          typeof msg.inputSampleRate === 'number' &&
          Number.isFinite(msg.inputSampleRate) &&
          msg.inputSampleRate >= 8000 &&
          msg.inputSampleRate <= 96_000
        ) {
          clientInputRate = msg.inputSampleRate;
        }
      } else if (msg.type === 'mute') {
        muted = Boolean(msg.muted);
      } else if (msg.type === 'barge_in') {
        driver?.bargeIn();
      } else if (msg.type === 'commit') {
        driver?.commit();
      } else if (msg.type === 'end') {
        session.close(1000, 'Call ended.');
      }
    });

    const runBotroomTurn = createRelayTurnRunner({
      runtime: this.runtime,
      deskChatId: params.chatId,
      account: params.account,
      isClosed: () => closed,
    });

    sendJson({ type: 'phase', phase: 'connecting' });

    const {
      botName,
      personName,
      prompt: systemPrompt,
      latestAssistantText,
    } = await buildVoiceSystemPrompt(this.runtime, params.account, params.chatId, botId);
    resolvedBotName = botName;
    resolvedPersonName = personName;
    if (closed) return;

    const call = this.runtime.calls?.active(params.account);
    if (call && call.chatId === params.chatId && call.botId === botId && call.id) {
      activeCallId = call.id;
    }
    const opening = resolveScheduledOpening(call, params.chatId, botId, latestAssistantText);
    openingText = opening;
    const openingKind: OpeningKind | undefined = opening
      ? call?.trigger === 'schedule'
        ? 'briefing'
        : 'reason'
      : undefined;
    const botVoice = voice.botVoice(params.account, botId);
    const chain = resolveCallEngineChain(voice, params.account, params.engineOverride);
    if (chain.length === 0) {
      sendJson({
        type: 'error',
        message: 'No live call engine is configured. Check Settings → Voice.',
        fatal: true,
      });
      session.close(1008, 'No live call engine ready.');
      return;
    }

    const recordTurn = (role: 'user' | 'assistant', text: string) => {
      const clean = text.trim();
      if (!clean) return;
      transcriptTurns.push({ role, text: clean, at: Date.now() });
    };

    const makeCallbacks = (): RealtimeCallbacks => ({
      onReady: (info) => {
        activeEngine = info.engine;
        sendJson({ type: 'session.ready', ...info });
      },
      onPhase: (phase) => sendJson({ type: 'phase', phase }),
      onAudioOut: (pcm24k) => sendPcm(pcm24k),
      onAudioClear: () => sendJson({ type: 'audio.clear' }),
      onAudioDone: () => sendJson({ type: 'audio.done' }),
      onUserTranscript: (text, final) => {
        sendJson({ type: 'transcript.user', text, final });
        if (final) recordTurn('user', text);
      },
      onAssistantTranscript: (text, final) => {
        sendJson({ type: 'transcript.assistant', text, final });
        if (final) recordTurn('assistant', text);
      },
      onToolStatus: (label) => sendJson({ type: 'tool.status', label }),
      onToolCall: async (call) => {
        if (call.executeNow && call.callerTranscript === '')
          return 'The latest speech was unclear. Ask the caller to confirm the action before proceeding.';
        const ac = new AbortController();
        toolCalls.add(ac);
        const { recentUser, recentDialogue } = collectRecentCallContext(
          transcriptTurns,
          Date.now(),
        );
        const executeNow = call.executeNow === true;
        const prompt = buildVoiceToolPrompt(
          call.request,
          call.callerTranscript ?? recentUser,
          recentDialogue,
          { executeNow, opening: openingText ?? null },
        );
        if (executeNow)
          liveActions.set(call.id, JSON.stringify({ request: call.request, result: null }));
        else inflightLookups.set(call.id, call.request.slice(0, 200));
        const work = runBotroomTurn(
          prompt,
          () => {},
          ac.signal,
          this.toolTimeoutMs,
          executeNow ? 'act' : 'lookup',
        );
        const tracked = work
          .then((result) => {
            if (!executeNow && result && result !== TOOL_TIMEOUT_HANDOFF) {
              inflightLookups.delete(call.id);
            }
            if (executeNow && result && result !== TOOL_TIMEOUT_HANDOFF) {
              liveActions.set(call.id, JSON.stringify({ request: call.request, result }));
            }
            return result;
          })
          .finally(() => toolCalls.delete(ac));
        if (!executeNow) return await tracked;
        return waitForLiveAction(tracked);
      },
      onEndCall: (reason) => {
        if (closed || hangupCloseTimer) return;
        sendJson({ type: 'call.end', ...(reason ? { reason } : {}) });
        hangupCloseTimer = setTimeout(() => {
          hangupCloseTimer = null;
          if (activeCallId) {
            try {
              this.runtime.calls?.end?.(params.account, activeCallId, 'completed');
            } catch {}
          }
          session.close(1000, reason?.slice(0, 120) || 'Call ended.');
        }, this.hangupDelayMs);
        hangupCloseTimer.unref?.();
      },
      onError: (message, fatal) => {
        sendJson({ type: 'error', message, fatal: Boolean(fatal) });
        if (fatal) session.close(1011, message.slice(0, 120));
      },
    });

    const createDriver = (resolved: ResolvedCallEngine): RealtimeDriver => {
      const cfg = {
        engine: resolved.engine,
        model: resolved.model,
        voice: resolved.engine === 'call-cascade' && botVoice ? botVoice : resolved.voice,
        botName,
        personName,
        opening,
        openingKind,
        systemPrompt: callSystemPrompt(systemPrompt, opening, openingKind),
        language: resolved.language,
        apiKey: resolved.apiKey,
        providerConfig: resolved.config,
      };
      const callbacks = makeCallbacks();
      if (this.createDriverOverride) {
        return this.createDriverOverride(resolved, cfg, callbacks, runBotroomTurn);
      }
      if (resolved.engine === 'gemini-live') {
        return createGeminiLiveDriver(cfg, callbacks);
      }
      if (resolved.engine === 'fish-live') {
        return createFishDuplexDriver(cfg, callbacks, runBotroomTurn);
      }
      if (
        resolved.engine === 'openai-live' ||
        resolved.engine === 'grok-voice' ||
        resolved.engine === 'fish-realtime'
      ) {
        return createOpenAiCompatibleRealtimeDriver(resolved.engine, cfg, callbacks);
      }
      return createStreamingCascadeDriver({
        voice,
        account: params.account,
        chatId: params.chatId,
        botVoice,
        config: cfg,
        callbacks,
        runTurn: runBotroomTurn,
      });
    };

    let connected = false;
    let lastError = 'Could not start live voice session.';
    for (const candidate of chain) {
      if (closed) return;
      const attempt = createDriver(candidate);
      try {
        await attempt.connect();
        if (closed) {
          attempt.close();
          return;
        }
        driver = attempt;
        connected = true;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        attempt.close();
      }
    }

    if (!connected || !driver || closed) {
      sendJson({ type: 'error', message: lastError, fatal: true });
      session.close(1011, lastError.slice(0, 120));
      return;
    }

    for (const pcm16k of earlyAudio.splice(0)) driver.sendAudio(pcm16k);
    earlyAudioBytes = 0;
  }

  endContext(context: string): void {
    for (const session of [...this.active]) {
      if (session.context === context) {
        session.close(1008, 'Session ended.');
      }
    }
  }

  close(): void {
    for (const session of [...this.active]) {
      session.close(1001, 'Server closing.');
    }
    this.server.close();
  }
}
