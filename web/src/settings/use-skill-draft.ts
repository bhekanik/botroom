import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  LIMITS,
  byteLength,
  slugify,
  userSkillsQuery,
  type ImportPreview,
  type ParsedSkill,
  type SkillFileBody,
  type UserSkill,
} from '@/data';

type Skipped = { path: string; reason: string }[];
type Text = { name: string; description: string; body: string; files: SkillFileBody[] };

export function useSkillDraft(existing: UserSkill | undefined) {
  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [files, setFiles] = useState<SkillFileBody[]>(existing?.fileText ?? []);
  const [read, setRead] = useState<ParsedSkill | null>(null);
  const [bundle, setBundle] = useState<ImportPreview | null>(null);
  const [skipped, setSkipped] = useState<Skipped>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = useQuery({ ...userSkillsQuery, enabled: !!bundle });
  const target = bundle ? mine.data?.skills.find((s) => s.slug === slugify(name)) : undefined;
  const text = { name, description, body, files };

  const take = (next: Text, skippedFiles: Skipped) => {
    setName(next.name);
    setDescription(next.description);
    setBody(next.body);
    setFiles(next.files);
    setSkipped(skippedFiles);
  };
  const loadParsed = (parsed: ParsedSkill, skippedFiles: Skipped) => {
    setRead(parsed);
    take(parsed, skippedFiles);
  };
  const loadImport = (preview: ImportPreview, skippedFiles: Skipped) => {
    setBundle(preview);
    take({ ...preview, files: [] }, [...skippedFiles, ...preview.skipped]);
  };

  return {
    ...text,
    setName,
    setDescription,
    setBody,
    setFiles,
    read,
    bundle,
    skipped,
    setSkipped,
    problem,
    setProblem,
    target,
    checkingTarget: !!bundle && mine.isPending,
    changed: differs(existing, text),
    valid: fits(text),
    loadParsed,
    loadImport,
  };
}

export type SkillDraft = ReturnType<typeof useSkillDraft>;

function differs(existing: UserSkill | undefined, next: Text) {
  if (!existing) return true;
  const saved = existing.fileText.map((f) => ({ path: f.path, text: f.text }));
  return (
    next.name !== existing.name ||
    next.description !== existing.description ||
    next.body !== existing.body ||
    JSON.stringify(next.files) !== JSON.stringify(saved)
  );
}

function fits({ name, description, body, files }: Text) {
  const bodyBytes = byteLength(body);
  const total = bodyBytes + files.reduce((sum, f) => sum + byteLength(f.text), 0);
  const filled = !!(name.trim() && description.trim() && body.trim());
  return (
    filled &&
    description.length <= LIMITS.description &&
    bodyBytes <= LIMITS.body &&
    total <= LIMITS.total
  );
}
