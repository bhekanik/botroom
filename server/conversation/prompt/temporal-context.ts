import { formatStamp, stampZone } from '../../tools/index.ts';
import { isMobileSurface } from '../client-surface.ts';
import type { ClientSurface } from '../client-surface.ts';
import type { PiPart } from '../record/pi-entry.ts';
import type { RequestMessage } from './request-message.ts';

type Content = string | PiPart[];

export const sentLine = (ms: number, zone: string) => `[sent ${formatStamp(ms, zone)}]`;
export const nowLine = (
  ms: number,
  { zone, configured }: { zone: string; configured: boolean },
  surface?: ClientSurface | null,
) => {
  const surfaceTag = surface
    ? ` · client: ${surface}${isMobileSurface(surface) ? ' (small phone screen; prefer inline secure cards with autoFill over Take control when a form can accept input)' : ''}`
    : '';
  return `[Now: ${formatStamp(ms, zone)} (${configured ? zone : 'UTC; workspace timezone not set'})${surfaceTag}]`;
};

const prepend = (content: Content, text: string): Content =>
  typeof content === 'string' ? `${text}\n${content}` : [{ type: 'text', text }, ...content];
const append = (content: Content, text: string): Content =>
  typeof content === 'string' ? `${content}\n${text}` : [...content, { type: 'text', text }];

export function withTemporalContext<Message extends RequestMessage>(
  messages: readonly Message[],
  {
    now,
    timezone,
    surface = null,
  }: { now: number; timezone: unknown; surface?: ClientSurface | null },
): Message[] {
  const where = stampZone(timezone);
  const out = new Array<Message>(messages.length);
  let pendingNow: number | null = now;
  let pendingSurface: ClientSurface | null = surface;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message?.role === 'assistant') {
      pendingNow = Number.isFinite(message.timestamp) ? message.timestamp! : null;
      pendingSurface = null;
      out[index] = message;
      continue;
    }
    if (message?.role !== 'user' && message?.role !== 'toolResult') {
      out[index] = message;
      continue;
    }
    let content = message.content;
    if (typeof content !== 'string' && !Array.isArray(content)) {
      out[index] = message;
      continue;
    }
    if (pendingNow !== null) {
      content = append(content, nowLine(pendingNow, where, pendingSurface));
      pendingNow = null;
      pendingSurface = null;
    }
    if (message.role === 'user' && Number.isFinite(message.timestamp))
      content = prepend(content, sentLine(message.timestamp!, where.zone));
    out[index] = { ...message, content };
  }
  return out;
}
