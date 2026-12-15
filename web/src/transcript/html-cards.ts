import { z } from '@/lib/zod-config';
import type { Block, Message } from '@/data';

export const HTML_CARD_MAX_BYTES = 200 * 1024;

const ShowHtmlArgs = z.object({
  title: z.string().trim().min(1).max(120),
  html: z.string().min(1),
  height: z.number().int().min(80).max(2000).optional().catch(undefined),
});

export type HtmlCardData = { title: string; html: string; height: number | null; scripts: boolean };

export function htmlCardOf(call: Block, result: Message | undefined): HtmlCardData | null {
  if (call.name !== 'show_html' || !result || result.isError) return null;
  const parsed = ShowHtmlArgs.safeParse(call.arguments);
  if (!parsed.success || new TextEncoder().encode(parsed.data.html).length > HTML_CARD_MAX_BYTES)
    return null;
  return {
    title: parsed.data.title,
    html: parsed.data.html,
    height: parsed.data.height ?? null,
    scripts: result.scriptless !== true,
  };
}
