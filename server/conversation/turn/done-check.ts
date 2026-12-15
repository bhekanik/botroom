const FORM =
  /\b(?:(?:in|as|into|on|to)\s+(?:a|an|one|the|my|our)?|make (?:it|that|them|this) (?:a|an))\s*(?:new\s+|google\s+)*(spreadsheet|sheet|page)\b(?!\s+asks?\b)/i;
const CHOICE =
  /\b(?:compare|comparison|decide|decision|choose|pick(?!\s+(?:up|out|off|over)\b)|recommend\w*|rank|shortlist|which (?:one|is|should|of)|best (?:option|one|value|choice))\b/i;
const LINK = /https?:\/\/\S+/i;
const NEXT = 'end with run_outcome ask or blocked and say what is missing.';

const MAKE = /\bMake a (sheet|spreadsheet|page) and give its link\./;
const NAME = /\bName a pick\./;
export const requestedArtifact = (doneWhen: string | null): string | null =>
  doneWhen?.match(MAKE)?.[1] ?? null;
const DROP_FORM =
  /^(?:please\s+)?(?:skip|drop|omit|no need for)\s+(?:the\s+)?(sheet|spreadsheet|page)$/i;

function* ownerLines(text: string) {
  let fenced: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const fence = /^\s*(`{3,}|~{3,})[^`]*$/.exec(line)?.[1];
    if (fence) {
      if (!fenced) fenced = fence;
      else if (fence[0] === fenced[0] && fence.length >= fenced.length && line.trim() === fence)
        fenced = null;
      continue;
    }
    if (fenced || /^\s*>|^(?: {4}|\t)/.test(line)) continue;
    yield line.replace(/`+[^`]*`+|"[^"]*"|“[^”]*”|‘[^’]*’/g, ' ');
  }
}

function dropsForm(text: string, form: string | null | undefined): boolean {
  if (!form) return false;
  for (const own of ownerLines(text)) {
    for (const sentence of own.split(/(?<=[.!?])\s+|;/)) {
      const drop = sentence
        .replace(/^\s*for (?:that|this|the) work item,\s*/i, '')
        .split(',', 1)[0]!
        .trim()
        .replace(/[.!?]+$/, '')
        .match(DROP_FORM)?.[1]
        ?.toLowerCase();
      if (drop && (drop === form || (drop !== 'page' && form !== 'page'))) return true;
    }
  }
  return false;
}

export function restoredArtifactOf(request: string, previous: string | null): string | null {
  const text = [...ownerLines(request)].join('\n');
  const form = text.match(FORM)?.[1]?.toLowerCase();
  const prior = requestedArtifact(previous);
  const kind = (value: string | null | undefined) => (value === 'spreadsheet' ? 'sheet' : value);
  return form && kind(form) === kind(prior) ? doneWhenOf(text, previous) : null;
}

export function doneWhenOf(request: unknown, previous: unknown = null): string | null {
  const text = typeof request === 'string' ? request : '';
  const priorForm = typeof previous === 'string' ? previous.match(MAKE)?.[1] : null;
  const form =
    text.match(FORM)?.[1]?.toLowerCase() ?? (dropsForm(text, priorForm) ? null : priorForm);
  const choice = CHOICE.test(text) || (typeof previous === 'string' && NAME.test(previous));
  const parts = [form && `Make a ${form} and give its link.`, choice && 'Name a pick.'].filter(
    Boolean,
  );
  return parts.length ? parts.join(' ') : null;
}

export function doneRefusal(
  doneWhen: unknown,
  outcome: { outcome?: unknown; evidence?: unknown; pick?: unknown } | null | undefined,
): string | null {
  if (outcome?.outcome !== 'done') return null;
  const evidence = typeof outcome.evidence === 'string' ? outcome.evidence : '';
  const form = typeof doneWhen === 'string' ? doneWhen.match(MAKE)?.[1] : null;
  if (form && !LINK.test(evidence))
    return `Not done: the request asked for a ${form}, and the evidence has no link to it. Put the link in the evidence. If it does not exist yet, ${NEXT}`;
  if (
    typeof doneWhen === 'string' &&
    NAME.test(doneWhen) &&
    !(typeof outcome.pick === 'string' && outcome.pick.trim())
  ) {
    return `Not done: the request asks for a choice, and no pick is named. Name the one you recommend in pick. If you cannot choose yet, ${NEXT}`;
  }
  return null;
}
