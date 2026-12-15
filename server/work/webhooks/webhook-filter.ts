export type WebhookFilter = {
  eventHeader?: string;
  eventValues?: string[];
  jsonField?: string;
  jsonValues?: string[];
  ignoreBotLoops?: boolean;
};

export type WebhookFilterOutcome = { matched: true } | { matched: false; reason: string };

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function readJsonPath(payload: unknown, path: string): unknown {
  let current: unknown = payload;
  for (const segment of path
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean)) {
    if (BLOCKED_KEYS.has(segment)) return undefined;
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    const record = current as Record<string, unknown>;
    if (!Object.hasOwn(record, segment)) return undefined;
    current = record[segment];
  }
  return current;
}

function scalarText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  return null;
}

function hasLoopMarker(headers: Readonly<Record<string, string>>, payload: unknown): string | null {
  if (headers['x-botroom-loop']) return 'loop_header_x_botroom_loop';
  const autoSubmitted = headers['auto-submitted']?.trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no')
    return `loop_auto_submitted:${autoSubmitted.slice(0, 40)}`;
  const suppress = headers['x-auto-response-suppress']?.trim().toLowerCase();
  if (
    suppress &&
    (suppress.includes('all') || suppress.includes('autoreply') || suppress.includes('oof'))
  )
    return 'loop_auto_response_suppress';
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    const payloadHeaders =
      obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)
        ? (obj.headers as Record<string, unknown>)
        : null;
    if (payloadHeaders) {
      for (const [key, value] of Object.entries(payloadHeaders)) {
        const lower = key.toLowerCase();
        const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
        if (lower === 'x-botroom-loop' && text) return 'loop_payload_header';
        if (lower === 'auto-submitted' && text && text !== 'no')
          return `loop_payload_auto_submitted:${text.slice(0, 40)}`;
      }
    }
  }
  return null;
}

export function evaluateWebhookFilter(
  filter: WebhookFilter | null | undefined,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): WebhookFilterOutcome {
  if (!filter || filter.ignoreBotLoops !== false) {
    const loopReason = hasLoopMarker(headers, payload);
    if (loopReason) return { matched: false, reason: loopReason };
  }
  if (!filter) return { matched: true };
  if (filter.eventHeader && filter.eventValues?.length) {
    const actual = headers[filter.eventHeader.trim().toLowerCase()]?.trim() || '';
    const allowed = filter.eventValues.map((value) => value.trim().toLowerCase()).filter(Boolean);
    if (!actual || !allowed.includes(actual.toLowerCase())) {
      return {
        matched: false,
        reason: `header_mismatch:${filter.eventHeader.trim().toLowerCase()}=${actual.slice(0, 60) || 'missing'}`,
      };
    }
  }
  if (filter.jsonField && filter.jsonValues?.length) {
    const value = readJsonPath(payload, filter.jsonField);
    const actual = scalarText(value);
    const allowed = filter.jsonValues.map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (actual === null || !allowed.includes(actual.trim().toLowerCase())) {
      return {
        matched: false,
        reason: `field_mismatch:${filter.jsonField.slice(0, 60)}=${(actual ?? 'missing').slice(0, 60)}`,
      };
    }
  }
  return { matched: true };
}

export function hasGmailLoopMarker(payload: unknown, ownEmail?: string | null): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const obj = payload as Record<string, unknown>;
  const data =
    obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : obj;
  const labels = data.labelIds ?? data.label_ids ?? data.labels;
  if (Array.isArray(labels)) {
    const upper = labels.map((item) => String(item).toUpperCase());
    if (upper.includes('SENT') && !upper.includes('INBOX')) return 'gmail_loop_sent_only';
    if (upper.includes('DRAFT') || upper.includes('SPAM') || upper.includes('TRASH'))
      return 'gmail_loop_excluded_label';
  }
  const senderRaw = scalarText(data.sender ?? data.from ?? data.from_email);
  if (ownEmail && senderRaw) {
    const normalizedOwn = ownEmail.trim().toLowerCase();
    if (normalizedOwn && senderRaw.toLowerCase().includes(normalizedOwn)) {
      return 'gmail_loop_own_sender';
    }
  }
  return hasLoopMarker({}, data);
}

export function extractEntityKey(
  payload: unknown,
  headers: Readonly<Record<string, string>>,
): string {
  const candidates = [
    'threadId',
    'thread_id',
    'data.threadId',
    'data.thread_id',
    'pull_request.id',
    'issue.id',
    'data.issue.id',
    'entity_id',
    'entityId',
    'data.id',
    'id',
  ];
  for (const path of candidates) {
    const value = scalarText(readJsonPath(payload, path));
    if (value && value.trim()) return `${path}:${value.trim().slice(0, 120)}`;
  }
  const event = headers['x-github-event'] || headers['x-event-type'] || '';
  return event ? `event:${event.trim().slice(0, 80)}` : 'default';
}
