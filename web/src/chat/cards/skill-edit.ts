import {
  byteLength,
  drafts,
  LIMITS,
  onForBot,
  type SkillProposal,
  type WorkspaceState,
} from '@/data';

export type Edit = {
  name: string;
  description: string;
  body: string;
  files: { path: string; text: string }[];
  scope: { all: boolean; bots: Record<string, boolean> };
};

export const initialEdit = (p: SkillProposal): Edit => ({
  name: p.name,
  description: p.description,
  body: p.body,
  files: p.files.map((f) => ({ path: f.path, text: f.text })),
  scope: { all: p.scope.all, bots: { ...p.scope.bots } },
});

export function typedEdit(key: string): Partial<Edit> {
  try {
    return drafts.has(key) ? (JSON.parse(drafts.get(key)) as Partial<Edit>) : {};
  } catch {
    return {};
  }
}

export function changedFields(edit: Edit, saved: Edit): Partial<Edit> {
  const changed: Partial<Edit> = {};
  for (const k of ['name', 'description', 'body'] as const)
    if (edit[k] !== saved[k]) changed[k] = edit[k] as never;
  if (JSON.stringify(edit.files) !== JSON.stringify(saved.files)) changed.files = edit.files;
  if (JSON.stringify(edit.scope) !== JSON.stringify(saved.scope)) changed.scope = edit.scope;
  return changed;
}

export function completeEdit(edit: Edit): boolean {
  return (
    [edit.name, edit.description, edit.body].every((text) => text.trim()) &&
    edit.description.length <= LIMITS.description &&
    byteLength(edit.body) <= LIMITS.body
  );
}

export function forEveryBot(scope: Edit['scope']): boolean {
  return scope.all && !Object.values(scope.bots).some((on) => !on);
}

export function audienceWords(scope: Edit['scope'], bots: WorkspaceState['bots']): string {
  if (forEveryBot(scope)) return 'every bot of yours';
  const names = bots.filter((b) => onForBot(scope, b.id)).map((b) => b.name);
  return names.length ? names.join(', ') : 'no bot yet';
}
