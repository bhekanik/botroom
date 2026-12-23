import type { PiEntry, PiMessage } from './pi-entry.ts';

export type ApprovalCard = {
  created?: number;
  status?: string;
  settled?: number | null;
  updated?: number | null;
  question?: unknown;
  payload?: { question?: unknown; [field: string]: unknown } | null;
};
export type QuietOptions = { pass?: (text: string) => boolean };

const WAIT = /\b(approv\w*|permission|allow|go-ahead|sign[- ]off|confirm\w*|card)\b/i;
const HOLD = [
  /^(?:(?:i(?:['’]m| am)?|we(?:['’]re| are)?|it(?:['’]s| is)?|(?:the|this|that) (?:command|action|card|request|step|search|tool|task|run|job|edit|change|update)(?: is)?) )?(?:waiting|paused|on hold|ready|pending) (?:for |on |until )?(?:(?:your )?(?:approval|permission|go-ahead|sign[- ]off|confirmation)|you (?:to )?(?:approve|allow|confirm)(?: (?:it|the card|the command))?)$/i,
  /^(?:i|we|it|this|that|(?:the|this|that) (?:command|action|card|request|step|search|tool|task|run|job|edit|change|update)) (?:needs?|requires?) your (?:approval|permission|go-ahead|sign[- ]off|confirmation)(?: to (?:run|resume|do|perform) (?:it|(?:that|this|the) (?:command|action|card|request|step|search|tool|task|run|job|edit|change|update)))?$/i,
  /^(?:then )?i['’]ll (?:continue|carry on|report(?: the result)?|let you know|share(?: it)?|post(?: it)?|run(?: it)?|pick it up)(?: (?:once|when|after|as soon as) you (?:approve|allow|confirm)(?: it)?| when it runs)?$/i,
  /^(?:approve|allow|confirm) (?:the|this|that) (?:card|command|request|action)(?: and i['’]ll (?:pick it up|continue|carry on|run it))?$/i,
  /^you can (?:approve|allow|confirm) (?:it|the card|the command|the request)$/i,
  /^let me know (?:once|when|after) you (?:approve|allow|confirm)(?: it)?$/i,
  /^nothing (?:else )?to do (?:until|before) you (?:approve|allow|confirm)(?: it)?$/i,
];
const OUTCOME =
  /\b(can['’]?t|cannot|couldn['’]?t|unable|fail\w*|error|denied|declined|refus\w*|won['’]?t|blocked|not allowed|expired)\b/i;
const MAX_LENGTH = 400;

const THING =
  '(?:the |a |an |your |that |this )?(?:computer|browser|tool|page|pages|tab|tabs|sheet|result|results|helper|search|command|job|response|site|sites|download|reads?|it|them)';
const WORKING = [
  new RegExp(
    `^(?:(?:i(?:['’]m| am)|we(?:['’]re| are)) )?(?:still )?waiting (?:for|on|until) ${THING}(?: to (?:come back|respond|reply|finish|load|start|run|wake up|come online|be ready))?$`,
    'i',
  ),
  new RegExp(
    `^${THING} (?:is|are) (?:still )?(?:running|loading|working|pending|not back yet|taking a while)$`,
    'i',
  ),
  /^(?:i['’]m |we['’]re )?still (?:working on it|on it|running|reading|checking|looking)$/i,
  /^(?:one moment|bear with me|hold on|give me a (?:moment|minute))$/i,
  /^(?:then )?i['’]ll (?:post|send|share|report|let you know|come back)(?: it| the result| with the result)?(?: as soon as| once| when) (?:it['’]s|it is|they['’]re|they are|it comes back|they come back|that['’]s|that is) (?:back|ready|done|finished|loaded)$/i,
];

function plainSentences(text: unknown): string[] {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (
    !trimmed ||
    trimmed.length > MAX_LENGTH ||
    /```|https?:\/\/|^\s*(?:[-*]|\d+\.)\s/m.test(trimmed) ||
    /\?/.test(trimmed) ||
    OUTCOME.test(trimmed)
  )
    return [];
  return trimmed
    .split(/(?<=[.!?;:])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
const phrase = (sentence: string) =>
  sentence
    .replace(/[.!;:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

export function waitingOnly(text: unknown): boolean {
  const sentences = plainSentences(text);
  if (!sentences.some((s) => WAIT.test(s))) return false;
  return sentences.every((sentence) => HOLD.some((pattern) => pattern.test(phrase(sentence))));
}

export function workWaitOnly(text: unknown): boolean {
  const sentences = plainSentences(text);
  return (
    sentences.length > 0 &&
    sentences.every((sentence) => WORKING.some((pattern) => pattern.test(phrase(sentence))))
  );
}

const DONE =
  /^(?:(?:it['’]s |that['’]s |i['’]m |we['’]re )?(?:all )?(?:done|finished|complete|completed|sorted)|all set|i['’]ve (?:finished|completed it|done it)|(?:the |this |your )?(?:task|request|job|work) (?:is )?(?:done|finished|complete|completed))[!.]*(?:\s*(?:[✅✔👍🎉]\uFE0F?)+)?$/iu;
const PLEASANTRY =
  /\s*(?:[—–-]\s*|\.\s*|,\s*)?(?:let me know if (?:you need|there['’]s) anything else|anything else\??|happy to help(?: further| with anything else)?|just shout if you need anything else)[.!]*$/i;

export function doneOnly(text: unknown): boolean {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed || trimmed.length > 160 || /```|https?:\/\//.test(trimmed)) return false;
  return DONE.test(trimmed.replace(PLEASANTRY, '').trim());
}

const PLAN =
  /^(?:on it|sure|okay|ok|will do|got it|right away|i['’]ll|i will|let me|i['’]m going to|starting)\b/i;

const textOf = (content: PiMessage['content']): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter((c) => c?.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('\n')
      : '';

function pendingAt(approvals: readonly ApprovalCard[], at: number): boolean {
  return approvals.some(
    (a) =>
      Number.isFinite(a?.created) &&
      a.created! <= at &&
      (a.status === 'pending' ||
        [a.settled, a.updated].some((time) => Number.isFinite(time) && time! > at)),
  );
}

const PROGRESS_NOTE = /\bI['’]ll send it when it['’]s ready\.?$/i;

const CARD_FILLER =
  /^(?:(?:a |one |quick )?question|(?:please )?(?:answer|reply|pick|choose)(?: (?:it|one))?(?: (?:in|on|below|with|using) (?:the )?card)?(?: below)?|(?:just )?let me know|i need (?:to know )?one thing(?: first)?|before i (?:carry on|continue|go on))$/i;
const CARD_NEAR_MS = 120_000;
const words = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
const cardQuestion = (card: ApprovalCard): string | null =>
  typeof card?.question === 'string'
    ? card.question
    : typeof card?.payload?.question === 'string'
      ? card.payload.question
      : null;

function repeatsQuestion(text: string, question: string): boolean {
  const asked = words(question);
  if (asked.split(' ').length < 3 || text.length > MAX_LENGTH * 2 || /```|https?:\/\//.test(text))
    return false;
  let found = false;
  for (const sentence of text
    .split(/(?<=[.!?:;])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const said = words(sentence);
    if (!said) continue;
    if (
      said.split(' ').length >= 2 &&
      (asked.includes(said) || (said.includes(asked) && said.length <= asked.length + 24))
    ) {
      found = true;
      continue;
    }
    if (CARD_FILLER.test(phrase(sentence))) continue;
    return false;
  }
  return found;
}

function repeatsCard(
  text: string,
  cards: readonly ApprovalCard[],
  start: number | null,
  at: number,
): boolean {
  return cards.some((card) => {
    const question = cardQuestion(card);
    if (
      !question ||
      !Number.isFinite(card.created) ||
      Math.abs(card.created! - at) > CARD_NEAR_MS ||
      (start !== null && card.created! < start)
    )
      return false;
    return repeatsQuestion(text, question);
  });
}

export function quietMessages(
  entries: readonly PiEntry[],
  approvals: readonly ApprovalCard[] = [],
  { pass = () => false }: QuietOptions = {},
): Set<PiMessage> {
  const quiet = new Set<PiMessage>();
  const notes = new Set<string>();
  let start: number | null = null,
    answered = false;
  for (const entry of entries)
    for (const message of entry.model ?? []) {
      if (message?.role === 'user') {
        start = Number.isFinite(message.timestamp) ? message.timestamp! : null;
        notes.clear();
        answered = false;
        continue;
      }
      if (
        message?.role !== 'assistant' ||
        message.errorMessage ||
        !Number.isFinite(message.timestamp)
      )
        continue;
      const text = textOf(message.content);
      if (pass(text)) {
        quiet.add(message);
        continue;
      }
      if (
        workWaitOnly(text) ||
        (pendingAt(approvals, message.timestamp!) && waitingOnly(text)) ||
        repeatsCard(text, approvals, start, message.timestamp!)
      ) {
        quiet.add(message);
        continue;
      }
      if (doneOnly(text)) {
        if (answered) quiet.add(message);
        continue;
      }
      if (!PROGRESS_NOTE.test(text.trim())) {
        if (text.trim() && !PLAN.test(text.trim())) answered = true;
        continue;
      }
      const note = text.trim();
      if (notes.has(note)) quiet.add(message);
      else notes.add(note);
    }
  return quiet;
}

const PLAN_MAX = 300;
const ACK = /^(?:on it|sure|okay|ok|will do|got it|right away)[.!,]?\s*/i;
const PROMISE = /^(?:on it|will do|right away)\b/i;
const INTENT =
  /^(?:i['’]ll|i will|let me|i['’]m going to|i am going to|starting|first,? i['’]ll)\b/i;
function planOnly(text: string): boolean {
  if (text.length > PLAN_MAX || /https?:\/\/|\n/.test(text) || !PLAN.test(text)) return false;
  const rest = text.replace(ACK, '').trim();
  if (!rest) return PROMISE.test(text);
  return INTENT.test(rest) && rest.split(/(?<=[.!?])\s+/).filter(Boolean).length === 1;
}

const savedSchedule = (message: PiMessage) =>
  message.role === 'toolResult' &&
  !message.isError &&
  /^\{"status":"scheduled"/.test(textOf(message.content));

export function resultOwed(
  entries: readonly PiEntry[],
  runIds: Iterable<string | undefined>,
  approvals: readonly ApprovalCard[] = [],
): boolean {
  const runs = new Set(runIds),
    quiet = quietMessages(entries, approvals);
  let inRequest = false,
    seen = false,
    scheduled = false;
  for (const entry of entries) {
    if (entry.kind === 'botroom.input') {
      inRequest = runs.has(entry.data?.runId);
      seen ||= inRequest;
      continue;
    }
    if (!inRequest) continue;
    for (const message of entry.model ?? []) {
      if (message && savedSchedule(message)) scheduled = true;
      if (message?.role !== 'assistant') continue;
      if (message.errorMessage) return false;
      const text = textOf(message.content).trim();
      if (!text || quiet.has(message) || PROGRESS_NOTE.test(text)) continue;
      if (planOnly(text) && !scheduled) continue;
      return false;
    }
  }
  return seen;
}

export function annotateQuietReplies<Entry extends PiEntry>(
  entries: Entry[],
  approvals: readonly ApprovalCard[] = [],
  options: QuietOptions = {},
): Entry[] {
  const quiet = quietMessages(entries, approvals, options);
  if (!quiet.size) return entries;
  return entries.map((entry) =>
    entry.model?.some((m) => quiet.has(m))
      ? { ...entry, model: entry.model!.map((m) => (quiet.has(m) ? { ...m, quiet: true } : m)) }
      : entry,
  );
}
