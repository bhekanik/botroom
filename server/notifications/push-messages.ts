import type { TranscriptEntry, TranscriptMessage } from './attention-model.ts';

const VAGUE_REASON =
  /^(?:needs?\s+(?:exact\s+)?(?:owner\s+)?(?:review|approval)|(?:owner\s+)?approval\s+(?:is\s+)?(?:needed|required)|requires?\s+(?:owner\s+)?approval|needs?\s+your\s+(?:approval|review)|review\s+(?:this|the)\s+(?:exact\s+)?(?:action|command))(?:[.!])?$/i;

function stripMarkdown(input: string): string {
  return input
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(^|\n)\s{0,3}#{1,6}\s+/g, '$1')
    .replace(/(^|\n)\s{0,3}(?:[-*+]|\d+\.)\s+/g, '$1')
    .replace(/(^|\n)\s{0,3}>\s?/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1');
}

function cleanText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const stripped = stripMarkdown(raw);
  const flat = stripped
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return undefined;
  if (flat.length <= maxLen) return flat;
  const cut = flat.slice(0, maxLen - 1);
  const space = cut.lastIndexOf(' ');
  const trimmed = space > maxLen * 0.6 ? cut.slice(0, space) : cut;
  return `${trimmed.trimEnd()}…`;
}

export function formatNotificationBody(raw: unknown, maxLen = 220): string | undefined {
  return cleanText(raw, maxLen);
}

export function formatNotificationSubtitle(raw: unknown, maxLen = 80): string | undefined {
  return cleanText(raw, maxLen);
}

export function extractQuestionOptions(
  options?: readonly unknown[] | null,
  { count = 3, chars = 28 }: { count?: number; chars?: number } = {},
): string[] {
  if (!Array.isArray(options) || !options.length) return [];
  const labels: string[] = [];
  for (const opt of options) {
    if (labels.length >= count) break;
    let raw: unknown = opt;
    if (opt && typeof opt === 'object') {
      const rec = opt as Record<string, unknown>;
      raw = rec.label ?? rec.title ?? rec.value;
    }
    const label = cleanText(raw, chars);
    if (label) labels.push(label);
  }
  return labels;
}

export function formatQuestionNotificationBody(
  question: unknown,
  options?: readonly unknown[] | null,
  maxLen = 220,
): string | undefined {
  const base = formatNotificationBody(question, maxLen);
  if (!base) return undefined;
  if (!Array.isArray(options) || options.length < 2 || options.length > 3) return base;
  const labels = extractQuestionOptions(options);
  if (labels.length < 2) return base;
  const suffix = ` (${labels.join(' / ')})`;
  if (base.length + suffix.length <= maxLen) return `${base}${suffix}`;
  return base;
}

export function extractNotificationImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  const match = raw.match(/!\[[^\]]*\]\((https:\/\/[^\s)]+)\)/i);
  if (!match?.[1]) return undefined;
  try {
    const parsed = new URL(match[1]);
    if (parsed.protocol !== 'https:') return undefined;
    if (parsed.href.length > 512) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function meaningful(value: unknown): string | undefined {
  const text = nonEmpty(value);
  return text && !VAGUE_REASON.test(text) ? text : undefined;
}

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function describePolicyCardPayload(
  rawPayload: unknown,
  crossing?: string | null,
): string | undefined {
  const payload = parseJsonObject(rawPayload);
  if (!payload) return formatNotificationBody(crossing);
  const kind = nonEmpty(payload.kind);
  const intent = meaningful(payload.intent);
  const review = parseJsonObject(payload.review);
  const args = parseJsonObject(payload.args);
  const input = parseJsonObject(payload.input);

  if (kind === 'tool' && args) {
    const tool = nonEmpty(payload.tool);
    if (tool === 'gmail_send') {
      const to = Array.isArray(args.to)
        ? args.to.filter((value): value is string => typeof value === 'string').join(', ')
        : nonEmpty(args.to);
      const subject = nonEmpty(args.subject);
      if (to && subject) return formatNotificationBody(`Send email to ${to}: ${subject}`);
      if (subject) return formatNotificationBody(`Send email: ${subject}`);
      if (to) return formatNotificationBody(`Send email to ${to}`);
    }
    if (tool?.startsWith('google_calendar_')) {
      const eventTitle = nonEmpty(args.summary) ?? nonEmpty(args.title);
      if (eventTitle) return formatNotificationBody(`Calendar event: ${eventTitle}`);
    }
    if (tool?.startsWith('google_docs_') || tool?.startsWith('google_sheets_')) {
      const docTitle = nonEmpty(args.title) ?? nonEmpty(args.name);
      if (docTitle) return formatNotificationBody(`Update document: ${docTitle}`);
    }
    if (tool === 'github_create_issue' || tool?.startsWith('github_')) {
      const repo = nonEmpty(args.repo) ?? nonEmpty(args.repository);
      const title = nonEmpty(args.title);
      if (repo && title) return formatNotificationBody(`GitHub (${repo}): ${title}`);
      if (title) return formatNotificationBody(`GitHub: ${title}`);
    }
    if (tool === 'web_read') {
      const url = nonEmpty(args.url);
      if (url) return formatNotificationBody(`Read ${url}`);
    }
  }

  if (kind === 'job' && input && nonEmpty(input.kind) === 'shell') {
    const command = nonEmpty(input.command);
    const inputIntent = meaningful(input.intent);
    if (intent) return formatNotificationBody(intent);
    if (inputIntent) return formatNotificationBody(inputIntent);
    if (command) return formatNotificationBody(`Run ${command}`);
  }

  const summary =
    intent ??
    meaningful(review?.summary) ??
    meaningful(payload.summary) ??
    meaningful(payload.title) ??
    meaningful(review?.reason) ??
    meaningful(crossing);
  return formatNotificationBody(summary);
}

export function describeApprovalPayload(rawPayload: unknown): string | undefined {
  const payload = parseJsonObject(rawPayload);
  if (!payload) return undefined;
  const details = parseJsonObject(payload.details);
  const command = nonEmpty(details?.command);
  const summary =
    meaningful(details?.summary) ??
    meaningful(details?.title) ??
    meaningful(details?.reason) ??
    meaningful(payload.reason) ??
    (command ? `Run ${command}` : undefined);
  return formatNotificationBody(summary);
}

function messageText(message: TranscriptMessage): string {
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text as string)
      .join('\n');
  }
  return '';
}

export function describeResultEntry(
  entries: readonly (TranscriptEntry & { runId?: unknown })[],
  runIds?: readonly string[],
): { body?: string; entryId?: string; imageUrl?: string } {
  const runSet = runIds && runIds.length ? new Set(runIds) : null;
  const scan = (filterRuns: boolean) => {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (filterRuns && runSet && typeof entry.runId === 'string' && !runSet.has(entry.runId)) {
        continue;
      }
      const model = entry.model ?? [];
      for (let j = model.length - 1; j >= 0; j--) {
        const message = model[j]!;
        if (message.role !== 'assistant') continue;
        const rawText = messageText(message);
        const body = formatNotificationBody(rawText);
        if (!body) continue;
        const entryId =
          typeof entry.id === 'string' || Number.isSafeInteger(entry.id)
            ? String(entry.id)
            : undefined;
        const imageUrl = extractNotificationImageUrl(rawText);
        return { body, entryId, ...(imageUrl ? { imageUrl } : {}) };
      }
    }
    return null;
  };
  return (runSet ? scan(true) : null) ?? scan(false) ?? {};
}
