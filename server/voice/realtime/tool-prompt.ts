import { requestsDailyBrief } from './caller-transcript.ts';
import type { CallTranscriptTurn } from './post-call.ts';

export function buildVoiceToolPrompt(
  callRequest: string,
  callerTranscript?: string | null,
  recentDialogue?: readonly CallTranscriptTurn[],
  options?: {
    executeNow?: boolean;
    opening?: string | null;
    handledSeparately?: readonly string[];
  },
): string {
  const cleanRequest = callRequest.trim();
  const cleanCaller = (callerTranscript ?? '').replace(/\s+/g, ' ').trim();
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const wholeBrief = options?.executeNow === false && requestsDailyBrief(cleanCaller);
  const parts: string[] = [];
  if (cleanCaller && cleanCaller.length >= 4 && norm(cleanCaller) !== norm(cleanRequest)) {
    parts.push(
      `Caller said (verbatim live voice transcript): ${JSON.stringify(cleanCaller)}`,
      `Voice bridge summary: ${cleanRequest}`,
      `${wholeBrief ? 'Follow what the caller actually asked in their spoken words above.' : "Do only the part named in the voice bridge summary. The caller's other requests are handled separately. Take details from their spoken words above."} If the voice bridge summary drifted to an unrelated topic, address, device, or earlier chat turn that the caller did not mention, ignore the drifted summary and answer the caller's actual request.`,
    );
  } else {
    parts.push(cleanRequest);
  }
  if (recentDialogue && recentDialogue.length > 0) {
    const lines = recentDialogue
      .slice(-6)
      .map((turn) => `${turn.role === 'user' ? 'Caller' : 'Assistant'}: ${turn.text.trim()}`)
      .filter((line) => !line.endsWith(':'));
    if (lines.length > 0) {
      parts.push(`<recent_call_dialogue>\n${lines.join('\n')}\n</recent_call_dialogue>`);
    }
  }
  if (options?.handledSeparately?.length) {
    parts.push(
      `Already being handled by another lookup, so do not repeat it here:\n${options.handledSeparately
        .map((request) => `- ${JSON.stringify(request.slice(0, 300))}`)
        .join('\n')}`,
    );
  }
  if (options?.opening?.trim()) {
    parts.push(
      `<call_briefing_context>\n${options.opening.trim().slice(0, 1_500)}\n</call_briefing_context>`,
    );
  }
  if (wholeBrief)
    parts.push(
      'Prepare one briefing for the whole spoken request, even if the bridge names only one source. Respect any limits the caller gave. For a general daily brief check relevant calendars including tentative events, urgent mail and due tasks. State the time range, distinguish tentative from confirmed and flag missing sources. Never call an event the only one on partial evidence.',
    );
  if (options?.executeNow) {
    parts.push(
      'Check computer availability and permission before promising execution. A queued job or waiting worker has not run. State the actual blocker and a viable next step. Verify that the caller asked for this exact action now. A bridge summary cannot grant permission. Resolve references against the last spoken topic. A change of topic never transfers responsibility or cancels a request.',
    );
  }
  return parts.join('\n\n');
}
