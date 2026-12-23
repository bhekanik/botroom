export type VoiceWorkItemLike = {
  title: string;
  kind?: string | null;
  status: string;
  waitingOn?: string | null;
  nextAction?: string | null;
  authority?: string | null;
  priority?: number;
  lastOutcome?: string | null;
};

const NON_HUMAN_KINDS = new Set(['audit', 'monitor']);

const SCHEDULED_WAIT_RE =
  /\bnext\b.{0,40}\b(?:check|watch|review|audit|scan|slot|scheduled)\b|\bscheduled\s+(?:watch|check|review|run)\b/i;

const INTERNAL_BOT_OPS_RE =
  /\b(?:receipt records|cross-bot|execution logs?|delivery logs?|roster audit|briefing workflow|handoff receipt|authori[sz]ed (?:specialist|cross-bot)|verification of [a-z]+bot)\b/i;

const EXTERNAL_ONLY_WAIT_RE =
  /\b(?:vendor|provider|allocation|refund confirmation|claim reply|tracking|closure|reopens?|closed until|starter-pack|split-form)\b|\breply from\b|^[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+reply\b/i;

const HUMAN_INPUT_HINT_RE =
  /\b(?:site url|url|upload|confirm|confirmation|decision|choice|pick|choose|approval|approve|sign|receipt|bank details|login|password|code|answer|details|documents?|payment|update|share|send|test)\b/i;

const GENERIC_PERSON_RE = /\b(?:you|your|user|owner|person)\b/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type PersonRefTokens = {
  names: string[];
  initials: string[];
};

export function extractPersonRefs(
  accountName: string | null | undefined,
  personName: string | null | undefined,
): PersonRefTokens {
  const names = new Set<string>();
  const initials = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const clean = raw?.trim();
    if (!clean || clean.includes('@')) return;
    if (clean.length >= 3) names.add(clean);
    else if (clean.length === 2 && /^[A-Z]{2}$/.test(clean)) initials.add(clean);
    const parts = clean.split(/\s+/).filter((part) => /^[A-Za-z][A-Za-z'-]*$/.test(part));
    for (const part of parts) {
      if (part.length >= 3) names.add(part);
    }
    if (parts.length >= 2) {
      const derived = parts.map((part) => part[0]!.toUpperCase()).join('');
      if (derived.length >= 2 && derived.length <= 4) initials.add(derived);
    }
  };
  add(accountName);
  add(personName);
  return { names: [...names], initials: [...initials] };
}

function mentionsPerson(text: string, personRefs: PersonRefTokens): boolean {
  if (GENERIC_PERSON_RE.test(text)) return true;
  for (const ref of personRefs.names) {
    if (new RegExp(`\\b${escapeRegex(ref)}(?:'s|’s)?\\b`, 'i').test(text)) return true;
  }
  for (const code of personRefs.initials) {
    if (new RegExp(`\\b${escapeRegex(code)}(?:'s|’s)?\\b`).test(text)) return true;
  }
  return false;
}

export function isWaitingOnPerson(item: VoiceWorkItemLike, personRefs: PersonRefTokens): boolean {
  if (item.lastOutcome === 'ask') return true;
  const waitingOn = item.waitingOn?.trim() ?? '';
  const kind = item.kind?.trim().toLowerCase() ?? '';
  if (waitingOn && mentionsPerson(waitingOn, personRefs)) return true;
  if (NON_HUMAN_KINDS.has(kind)) return false;
  if (waitingOn) {
    if (SCHEDULED_WAIT_RE.test(waitingOn)) return false;
    if (INTERNAL_BOT_OPS_RE.test(waitingOn)) return false;
    if (EXTERNAL_ONLY_WAIT_RE.test(waitingOn)) return false;
    if (item.authority === 'ask') return true;
    if (item.authority === 'read' && item.status !== 'blocked') {
      return HUMAN_INPUT_HINT_RE.test(waitingOn);
    }
    return true;
  }
  return item.authority === 'ask' || item.status === 'blocked';
}

function trimOnBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const floor = Math.floor(maxChars * 0.6);
  const cut = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf(' '));
  return (cut >= floor ? slice.slice(0, cut) : slice).trimEnd();
}

export function resolveScheduledOpening(
  call:
    | {
        status: string;
        chatId: string;
        botId: string;
        trigger: string;
        reason?: string | null;
      }
    | null
    | undefined,
  chatId: string,
  botId: string,
  latestAssistantText: string | null | undefined,
  maxChars = 4_000,
): string | undefined {
  if (
    !call ||
    call.status !== 'answered' ||
    call.chatId !== chatId ||
    call.botId !== botId ||
    call.trigger === 'user_call'
  ) {
    return undefined;
  }
  const stored = call.reason?.trim() || '';
  const recent = latestAssistantText?.trim() || '';
  if (call.trigger === 'schedule' && recent) {
    if (!stored) return trimOnBoundary(recent, maxChars);
    const prefix = stored.slice(0, Math.min(80, stored.length));
    if (recent.length > stored.length && recent.startsWith(prefix)) {
      return trimOnBoundary(recent, maxChars);
    }
  }
  return stored ? trimOnBoundary(stored, maxChars) : undefined;
}
