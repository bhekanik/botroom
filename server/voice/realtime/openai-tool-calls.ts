import {
  BOTROOM_ACT_TOOL,
  END_CALL_TOOL,
  type RealtimeCallbacks,
  type RealtimeSessionConfig,
} from './protocol.ts';
import type { RealtimeServerEvent } from './openai-session.ts';
import type { ToolWaitGate } from './tool-wait-gate.ts';
import type { createCallerTranscriptTracker } from './caller-transcript.ts';
import {
  backgroundLookupAck,
  checkEndCallAgainstLookups,
  END_CALL_ACK,
  parseRealtimeActArgs,
  runBackgroundLookup,
  type BackgroundLookupQueue,
} from './background-lookups.ts';

export type OpenAiToolCallHost = {
  config: RealtimeSessionConfig;
  callbacks: RealtimeCallbacks;
  isFish: boolean;
  toolWaitGate: ToolWaitGate;
  callerSpeech: ReturnType<typeof createCallerTranscriptTracker>;
  backgroundLookups: BackgroundLookupQueue;
  isClosed: () => boolean;
  isSpeaking: () => boolean;
  isUserSpeaking: () => boolean;
  isResponseInFlight: () => boolean;
  hasSpokenSinceUser: () => boolean;
  sendJson: (payload: unknown) => void;
  sendToolOutputNow: (callId: string, output: string) => void;
  deliverToolOutput: (callId: string, output: string) => void;
  scheduleEndCall: (reason: string, awaitingGoodbye: boolean, delayMs: number) => void;
};

function parseToolArguments(raw: string | undefined): Record<string, unknown> {
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return { request: raw ?? '' };
  }
}

export async function handleOpenAiFunctionCall(
  host: OpenAiToolCallHost,
  event: RealtimeServerEvent,
): Promise<void> {
  const {
    config,
    callbacks,
    isFish,
    toolWaitGate,
    callerSpeech,
    backgroundLookups,
    isClosed,
    isSpeaking,
    isUserSpeaking,
    isResponseInFlight,
    hasSpokenSinceUser,
    sendJson,
    sendToolOutputNow,
    deliverToolOutput,
    scheduleEndCall,
  } = host;
  const id = event.call_id || `call_${Date.now()}`;
  const name = event.name || BOTROOM_ACT_TOOL.name;
  const parsed = parseToolArguments(event.arguments);

  if (name === END_CALL_TOOL.name) {
    const callerAllowedEnd = parsed.caller_allowed_end === true;
    const guard = checkEndCallAgainstLookups(backgroundLookups, callerAllowedEnd);
    if (guard.blocked) {
      deliverToolOutput(id, guard.output);
      return;
    }
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim().slice(0, 140)
        : 'Call ended by assistant.';
    if (isSpeaking() || hasSpokenSinceUser()) {
      scheduleEndCall(reason, false, isSpeaking() ? 6_000 : 400);
      return;
    }
    sendToolOutputNow(id, END_CALL_ACK);
    if (!isFish) sendJson({ type: 'response.create' });
    scheduleEndCall(reason, true, 4_500);
    return;
  }

  const { request, executeNow, statusLabel } = parseRealtimeActArgs(parsed, config.botName);
  if (!executeNow) {
    backgroundLookups.started(id, statusLabel);
    callbacks.onToolStatus(statusLabel);
    await callerSpeech.waitForFinal(250, isClosed);
    if (isClosed()) {
      if (backgroundLookups.finished(id) && !toolWaitGate.hasActiveTool())
        callbacks.onToolStatus(null);
      return;
    }
    const callerTranscript = callerSpeech.current();
    deliverToolOutput(id, backgroundLookupAck(statusLabel));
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
      statusLabel,
      isClosed,
      canFlushNow: () => !isSpeaking() && !isUserSpeaking() && !isResponseInFlight(),
      hasOtherActiveTools: () => toolWaitGate.hasActiveTool(),
    });
    return;
  }

  toolWaitGate.toolStarted(isSpeaking());
  callbacks.onToolStatus(statusLabel);
  if (!isSpeaking()) callbacks.onPhase('thinking');
  await callerSpeech.waitForFinal(900, isClosed);
  if (isClosed()) {
    if (toolWaitGate.toolFinished() && !backgroundLookups.hasActive()) callbacks.onToolStatus(null);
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
      executeNow: true,
      ...(callerTranscript ? { callerTranscript } : {}),
    });
  } catch (error) {
    output = `Error: ${error instanceof Error ? error.message : 'Action failed.'}`;
  } finally {
    if (toolWaitGate.toolFinished() && !backgroundLookups.hasActive()) callbacks.onToolStatus(null);
  }
  if (!isClosed()) deliverToolOutput(id, output);
}
