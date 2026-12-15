export const JOURNAL_PAYLOAD_LIMIT = 8000;

type Payload = Record<string, unknown>;

const lines = (...parts: unknown[]) =>
  parts
    .flat()
    .filter((part) => typeof part === 'string' && part.trim())
    .join('\n');

const WORDS: Record<string, (payload: Payload) => string> = {
  message: (payload) => lines(payload.text),
  outcome: (payload) => lines(payload.title, payload.text),
  helper_result: (payload) =>
    lines(
      payload.task,
      payload.summary,
      ((payload.findings ?? []) as ({ text?: unknown } | null | undefined)[]).map(
        (finding) => finding?.text ?? finding,
      ),
      payload.limitations,
    ),
  approval_result: (payload) =>
    lines(
      payload.summary,
      payload.decision === 'allow' ? 'approved' : payload.decision === 'deny' ? 'denied' : '',
    ),
};

export function journalText(kind: string, payload: unknown): string {
  const read = WORDS[kind];
  return read && payload && typeof payload === 'object' ? read(payload as Payload).trim() : '';
}

export function searchKindOf(journalKind: string): 'message' | 'decision' | 'result' | null {
  if (journalKind === 'message') return 'message';
  if (journalKind === 'approval_result') return 'decision';
  if (journalKind === 'outcome' || journalKind === 'helper_result') return 'result';
  return null;
}

export const JOURNAL_KINDS_OF = Object.freeze({
  message: ['message'],
  decision: ['approval_result'],
  result: ['outcome', 'helper_result'],
});

export function fitPayload(payload: Payload, field = 'text'): Payload {
  if (JSON.stringify(payload).length <= JOURNAL_PAYLOAD_LIMIT) return payload;
  let text = String(payload[field] ?? '');
  let out = { ...payload, [field]: text, truncated: true };
  while (JSON.stringify(out).length > JOURNAL_PAYLOAD_LIMIT && text.length > 0) {
    text = text
      .slice(
        0,
        Math.max(0, text.length - Math.max(1, JSON.stringify(out).length - JOURNAL_PAYLOAD_LIMIT)),
      )
      .trimEnd();
    out = { ...payload, [field]: `${text}…`, truncated: true };
  }
  return out;
}
