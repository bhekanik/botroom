import type { ToolsInput } from './tools-options.ts';
import { wireToolPrompt } from './tools-prompt.ts';
import { wireToolGroups } from './tools-groups.ts';
import { wireToolExtension } from './tools-extension.ts';
import type { Late } from './late.ts';

export function wireTools(before: ToolsInput, late: Late) {
  const { preparePrivateContext, coveredByCut, dreamEntry } = wireToolPrompt(before, late);

  const groups = wireToolGroups(before, late);

  wireToolExtension(before, late, { ...groups, preparePrivateContext, coveredByCut });
  return { dreamEntry };
}

export type ToolsStage = ReturnType<typeof wireTools>;
