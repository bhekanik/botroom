const VAGUE =
  /^(?:needs?\s+(?:exact\s+)?(?:owner\s+)?(?:review|approval)|(?:owner\s+)?approval\s+(?:is\s+)?(?:needed|required)|requires?\s+(?:owner\s+)?approval|needs?\s+your\s+(?:approval|review)|review\s+(?:this|the)\s+(?:exact\s+)?(?:action|command))(?:[.!])?$/i;

export const flat = (value: unknown, max = 200): string => {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export function botIntent(details: unknown): string | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const record = details as Record<string, unknown>;
  const input =
    record.input && typeof record.input === 'object' && !Array.isArray(record.input)
      ? (record.input as Record<string, unknown>)
      : {};
  for (const value of [input.description, record.reason]) {
    const text = flat(value, 320);
    if (text && !VAGUE.test(text)) return text;
  }
  return null;
}
