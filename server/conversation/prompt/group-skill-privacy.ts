import { createHash } from 'node:crypto';
import { DISCOVERY_PREFIX } from '../../skills/index.ts';

type TextPart = { type: 'text'; text: string };
type ToolCallPart = {
  type: 'toolCall';
  id: string;
  name: string;
  arguments?: Record<string, unknown>;
};
type Part = TextPart | ToolCallPart | { type: 'thinking' };
type Content = string | Part[];
type SystemMessage = { role: 'system'; content?: Content; sections?: Record<string, unknown> };
type UserMessage = { role: 'user'; content?: Content };
type ToolResultMessage = {
  role: 'toolResult';
  toolCallId: string;
  toolName?: string;
  content?: Content;
  details?: unknown;
};
type AssistantMessage = { role: 'assistant'; content?: Content };
type Message = SystemMessage | UserMessage | ToolResultMessage | AssistantMessage;

export const WITHHELD_SKILL_RESULT = 'This skill text is not available in this request.';

export const WITHHELD_SUMMARY =
  'The conversation before this point was condensed, and that summary is not available in this request. Use journal_search and journal_read to read earlier messages.';

const SUMMARY_PREFIX =
  'The conversation history before this point was compacted into the following summary:\n\n<summary>\n';
const SUMMARY_SUFFIX = '\n</summary>';

export const summaryFingerprint = (summary: string) =>
  createHash('sha256').update(summary).digest('hex');

export function summaryIn(text: string): string | null {
  const found = typeof text === 'string' ? text.indexOf(SUMMARY_PREFIX) : -1;
  if (found < 0) return null;
  const start = found + SUMMARY_PREFIX.length,
    end = text.lastIndexOf(SUMMARY_SUFFIX);
  return end < start ? text.slice(start) : text.slice(start, end);
}

function withReadableSummaries(message: UserMessage, allowed: (summary: string) => boolean) {
  const readable = (text: string) => {
    const summary = summaryIn(text);
    return summary === null || allowed(summary) ? text : WITHHELD_SUMMARY;
  };
  if (typeof message.content === 'string')
    return { ...message, content: readable(message.content) };
  if (!Array.isArray(message.content)) return message;
  return {
    ...message,
    content: message.content.map((part) =>
      part?.type === 'text' ? { ...part, text: readable(part.text) } : part,
    ),
  };
}

const WITHHELD_ARGUMENTS = Object.freeze({
  skill_load: Object.freeze({ id: 'withheld' }),
  skill_file: Object.freeze({ skill: 'withheld', path: 'withheld' }),
});
const isSkillTool = (name: string | undefined): name is keyof typeof WITHHELD_ARGUMENTS =>
  Object.hasOwn(WITHHELD_ARGUMENTS, name ?? '');

function endOfArray(text: string, start: number): number {
  if (text[start] !== '[') return -1;
  let depth = 0,
    quoted = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '\\') index += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '[' || char === '{') depth += 1;
    else if (char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

function withCurrentDiscovery(text: string, discovery: string): string {
  let out = '',
    from = 0;
  for (;;) {
    const found = text.indexOf(DISCOVERY_PREFIX, from);
    if (found < 0) return out + text.slice(from);
    const start = found + DISCOVERY_PREFIX.length,
      end = endOfArray(text, start);
    out += text.slice(from, start) + discovery;
    if (end < 0) return out;
    from = end;
  }
}

function systemMessage(message: SystemMessage, discovery: string) {
  const sections =
    message.sections &&
    Object.fromEntries(
      Object.entries(message.sections).map(([key, value]) => [
        key,
        typeof value === 'string' ? withCurrentDiscovery(value, discovery) : value,
      ]),
    );
  return {
    ...message,
    ...(typeof message.content === 'string'
      ? { content: withCurrentDiscovery(message.content, discovery) }
      : {}),
    ...(sections ? { sections } : {}),
  };
}

type Withholding = {
  account: string | null;
  ownersOf: (callId: string) => string[];
  isBuiltIn: (id: unknown) => boolean;
  discovery: string;
  summaryAllowed?: (summary: string) => boolean;
};

export function withholdSkillText(
  messages: Message[],
  { account, ownersOf, isBuiltIn, discovery, summaryAllowed = () => false }: Withholding,
) {
  const calls = new Map<string, ToolCallPart[]>();
  for (const message of messages) {
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue;
    for (const part of message.content)
      if (part?.type === 'toolCall' && isSkillTool(part.name))
        calls.set(part.id, [...(calls.get(part.id) ?? []), part]);
  }
  const owned = (id: string) => {
    const owners = ownersOf(id);
    return !!account && owners.length === 1 && owners[0] === account;
  };
  const builtIn = (part: ToolCallPart) =>
    part.name === 'skill_load' && isBuiltIn(part.arguments?.id);
  const kept = (id: string) => {
    const parts = calls.get(id) ?? [];
    return parts.length > 0 && (parts.every(builtIn) || owned(id));
  };

  const lastPerson = messages.findLastIndex((message) => message?.role === 'user');
  const shortened = new Set<string>();
  const shortId = (id: string) => String(id).split('|')[0]!;
  const out = messages.flatMap((message, index): Message[] => {
    if (message?.role === 'system') return [systemMessage(message, discovery)];
    if (message?.role === 'user') return [withReadableSummaries(message, summaryAllowed)];
    if (message?.role === 'toolResult') {
      const toolCallId = shortened.has(message.toolCallId)
        ? shortId(message.toolCallId)
        : message.toolCallId;
      if (
        !isSkillTool(message.toolName ?? calls.get(message.toolCallId)?.[0]?.name) ||
        kept(message.toolCallId)
      )
        return [{ ...message, toolCallId }];
      const { details: _details, ...rest } = message;
      return [{ ...rest, toolCallId, content: [{ type: 'text', text: WITHHELD_SKILL_RESULT }] }];
    }
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) return [message];
    const thinkingGoes =
      index < lastPerson && message.content.some((part) => part?.type === 'thinking');
    const content = message.content
      .filter((part) => !(thinkingGoes && part?.type === 'thinking'))
      .map((part) => {
        if (part?.type !== 'toolCall') return part;
        if (thinkingGoes) shortened.add(part.id);
        const id = thinkingGoes ? shortId(part.id) : part.id;
        return {
          ...part,
          id,
          ...(isSkillTool(part.name) && !kept(part.id)
            ? { arguments: WITHHELD_ARGUMENTS[part.name] }
            : {}),
        };
      });
    return content.length ? [{ ...message, content }] : [];
  });
  return out;
}
