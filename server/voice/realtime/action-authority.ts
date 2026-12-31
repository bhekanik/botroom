import type { CallTranscriptTurn } from './post-call.ts';

const ACTION =
  '(?:accept|add|approve|archive|book|buy|call|cancel|change|close|complete|confirm|create|decline|delete|dismiss|do|email|forward|handle|invite|lock|make|mark|message|move(?! on\\b)|open|order|pause|pay|play|post|put|remind|remove|renew|reply|reschedule|resume|run(?! (?:through|over)\\b)|save|schedule|send|set|share|snooze|start|submit|switch|take care of|tell|text|turn|unlock|unsubscribe|update(?! me\\b)|write)';

const NOT_NOW =
  /\b(?:don['’]?t|do not|not (?:now|yet|right now|today)|never ?mind|never|hold (?:off|on)|wait|later|after (?:the|this|our) call|when we hang up|once we hang up|stop|forget (?:it|that|about))\b/i;

const NOW = /\b(?:now|right away|straight away|immediately|this (?:second|minute|instant))\b/i;

const LEAD_IN =
  "(?:(?:ok(?:ay)?|yes|yeah|yep|sure|please|alright|all right|right|so|well|actually|and|then|just|great|perfect|no problem|right now|now|go ahead and|go ahead|let['’]?s|you can|i(?:['’]d| would) like you to|i (?:want|need) you to)[,\\s]+)*";

const COMMAND = new RegExp(`^${LEAD_IN}(?:please\\s+)?${ACTION}\\b`, 'i');
const GO_AHEAD = new RegExp(`\\bgo ahead(?:,)?(?: and| then)?,? (?:please )?${ACTION}\\b`, 'i');
const POLITE_COMMAND = new RegExp(
  `^${LEAD_IN}(?:can|could|will|would) you (?:please |just |go ahead and )*${ACTION}\\b`,
  'i',
);
const LOOKUP =
  /^(?:(?:ok(?:ay)?|so|and|well|right|please)[,\s]+)*(?:what|when|where|who|which|why|how|is|are|am|was|were|do (?:i|we|you|they)|does|did|has|have|check|find out|look up|tell me|show me)\b/i;
const AGREEMENT =
  /^(?:(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|absolutely|definitely|correct|go ahead|go for it|do it|do that|that['’]?s (?:right|fine)|sounds good|perfect|great|thanks|thank you|now|right now)[,.!\s]*)+$/i;
const OFFER = new RegExp(
  `\\b(?:shall i|should i|do you want me to|want me to|would you like me to|can i)\\b[^.?!]*\\b${ACTION}\\b[^.?!]*\\?`,
  'i',
);

function sentences(text: string): string[] {
  return (text.match(/[^.?!]+[.?!]*/g) ?? []).map((part) => part.trim()).filter(Boolean);
}

function commandsActionNow(sentence: string): boolean {
  const immediate = NOW.test(sentence.replace(/^now[,\s]+/i, ''));
  if (POLITE_COMMAND.test(sentence)) return immediate;
  if (sentence.endsWith('?') || LOOKUP.test(sentence)) return false;
  if (GO_AHEAD.test(sentence)) return true;
  return COMMAND.test(sentence) && immediate;
}

export function isImmediateActionRequest(text: string, offer?: string | null): boolean {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || NOT_NOW.test(clean)) return false;
  if (sentences(clean).some(commandsActionNow)) return true;
  if (!offer || !AGREEMENT.test(clean)) return false;
  const offered = OFFER.exec(offer)?.[0];
  return offered !== undefined && NOW.test(offered);
}

function offerBefore(turns: readonly CallTranscriptTurn[], callerWords: string): string | null {
  const lastCaller = turns.findLastIndex((turn) => turn.role === 'user');
  const recorded = lastCaller >= 0 && turns[lastCaller]!.text.trim() === callerWords.trim();
  const before = recorded ? turns.slice(0, lastCaller) : turns;
  return before.findLast((turn) => turn.role === 'assistant')?.text ?? null;
}

export function callerAskedForActionNow(
  turns: readonly CallTranscriptTurn[],
  latestWords: string | null | undefined,
  recentWords?: string | null,
): boolean {
  const latest = latestWords?.trim() || recentWords?.trim() || '';
  if (!latest || NOT_NOW.test(latest)) return false;
  if (isImmediateActionRequest(latest, offerBefore(turns, latest))) return true;
  if (latest.endsWith('?') || LOOKUP.test(latest)) return false;
  return isImmediateActionRequest(recentWords ?? '');
}

export const ACTION_NOT_STARTED =
  'Nothing was done. The caller has not clearly asked for this to happen during the call. If they asked a question, call botroom_act again with execute_now: false. If they gave you a task, confirm you noted it for after the call. If they want it done on the call, ask "Shall I do that now?" and wait for a yes. Never say it is done.';
