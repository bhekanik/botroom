import { UNATTENDED_REASON } from '../../trust/index.ts';

type ToolMessage = { role?: string; toolName?: unknown; isError?: unknown; content?: unknown };

const SOURCES: readonly (readonly [RegExp, string])[] = [
  [/mail/, 'mail'],
  [/calendar/, 'calendar'],
  [/todo|to_do/, 'To Do'],
  [/^web_/, 'the web'],
];

function sourceName(tool: unknown): string {
  const name = typeof tool === 'string' ? tool : '';
  return SOURCES.find(([pattern]) => pattern.test(name))?.[1] ?? 'other sources';
}

export function blockedSourcesNotice(messages: readonly ToolMessage[]): string | null {
  const names = new Set(
    messages
      .filter(
        (message) =>
          message.role === 'toolResult' &&
          JSON.stringify(message.content ?? '').includes(`Policy deny: ${UNATTENDED_REASON}`),
      )
      .map((message) => sourceName(message.toolName)),
  );
  if (!names.size) return null;
  const list = new Intl.ListFormat('en-GB').format([...names]);
  return `I couldn’t check ${list} in this run. A safety rule blocked it because the run held a saved password.`;
}
