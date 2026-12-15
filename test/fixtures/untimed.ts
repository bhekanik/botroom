import type { ImageContent, Message, TextContent } from '@earendil-works/pi-ai';

const SENT = /^\[sent [^\]\n]+\]$/,
  NOW = /^\[Now: [^\]\n]+\]$/;

const untimedContent = (content: string | (TextContent | ImageContent)[]) =>
  typeof content === 'string'
    ? content.replace(/^\[sent [^\]\n]+\]\n/, '').replace(/\n\[Now: [^\]\n]+\]$/, '')
    : content.filter(
        (part) => !(part?.type === 'text' && (SENT.test(part.text) || NOW.test(part.text))),
      );

export const untimed = <M extends Message>(messages: readonly M[]): M[] =>
  messages.map((message) =>
    (message?.role === 'user' || message?.role === 'toolResult') &&
    (typeof message.content === 'string' || Array.isArray(message.content))
      ? ({ ...message, content: untimedContent(message.content) } as M)
      : message,
  );
