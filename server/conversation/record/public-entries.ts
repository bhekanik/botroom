import { z } from 'zod';
import {
  NativeId,
  PublicBlock,
  PublicEntry,
  PublicMessage,
  type PublicEntryValue,
} from '../../../contracts/index.ts';
import { coordinatorInput } from '../../../contracts/index.ts';
import type { PiEntry } from './pi-entry.ts';

const nativeEntry = z.object({ id: NativeId, model: z.array(z.unknown()).default([]) });
const nativeMessage = PublicMessage.omit({ content: true }).extend({
  content: z.unknown().optional(),
});

export function publicEntry(input: unknown): PublicEntryValue {
  const entry = nativeEntry.parse(input);
  if (coordinatorInput(input)) return PublicEntry.parse({ id: entry.id, model: [] });
  const model: z.infer<typeof PublicMessage>[] = [];
  for (const value of entry.model) {
    const message = nativeMessage.safeParse(value);
    if (!message.success) continue;
    const { content, ...metadata } = message.data;
    const blocks: unknown[] =
      typeof content === 'string'
        ? [{ type: 'text', text: content }]
        : Array.isArray(content)
          ? content
          : [];
    const visible: z.infer<typeof PublicBlock>[] = [];
    for (const block of blocks) {
      const parsed = PublicBlock.safeParse(block);
      if (parsed.success) visible.push(parsed.data);
    }
    model.push({ ...metadata, content: visible });
  }
  return PublicEntry.parse({ id: entry.id, model });
}

export const withoutSystemPrompt = (entries: PiEntry[]): PiEntry[] =>
  entries.map((entry) => (entry.kind === 'pi.system' ? { ...entry, model: [] } : entry));
