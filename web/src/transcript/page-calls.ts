import { z } from '@/lib/zod-config';
import type { Block, Message } from '@/data';

export type PageCallData = { pageId: string; title: string };

const Published = z.looseObject({
  status: z.literal('published'),
  id: z.string().regex(/^[a-f0-9]{32}$/),
  title: z.string(),
});

export function pageCallOf(call: Block, result: Message | undefined): PageCallData | null {
  if (call.name !== 'publish_page' || !result || result.isError) return null;
  for (const block of result.content) {
    if (block.type !== 'text' || !block.text) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(block.text);
    } catch {
      continue;
    }
    const made = Published.safeParse(parsed);
    if (made.success)
      return { pageId: made.data.id, title: made.data.title.trim().slice(0, 120) || 'Page' };
  }
  return null;
}
