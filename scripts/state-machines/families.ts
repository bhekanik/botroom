import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { importsOf } from '../check-layers.ts';
import { webFile } from '../check-web-layers.ts';

export const FAMILIES = 'scripts/state-machines/families.json';
export const AUDIT = 'docs/research/implicit-state-machines-2026-11-16.md';

const path = z.string().regex(/^(?!\/)(?!.*\.\.)[A-Za-z0-9_.@/-]+$/, 'a repository-relative path');
const ownerRef = z
  .string()
  .regex(/^(?!\/)(?!.*\.\.)[A-Za-z0-9_.@/-]+#[A-Za-z_$][\w$]*$/, 'a path and #symbol');
const why = z.string().min(20);
const base = {
  id: z.string().regex(/^SM-\d{3}$/),
  name: z.string().min(1),
  domain: z.string().min(1),
  mark: z.string().min(1),
};
const explicit = { owner: ownerRef, evidence: z.array(path).min(1), why };

export const family = z.discriminatedUnion('outcome', [
  z.object({ ...base, outcome: z.literal('pending') }).strict(),
  z
    .object({ ...base, outcome: z.literal('machine'), machines: z.array(z.string().min(1)).min(1) })
    .strict(),
  z.object({ ...base, outcome: z.literal('table'), ...explicit }).strict(),
  z.object({ ...base, outcome: z.literal('derived'), ...explicit }).strict(),
  z.object({ ...base, outcome: z.literal('retired'), why }).strict(),
]);
export type Family = z.infer<typeof family>;

function auditIds(root: string): string[] {
  const file = resolve(root, AUDIT);
  return existsSync(file)
    ? [...readFileSync(file, 'utf8').matchAll(/^\| (SM-\d{3})\. \[/gm)].flatMap((m) => m[1] ?? [])
    : [];
}

const SWIFT_MODULE = /\/Sources\/([^/]+)\//;

const importsByFile = new Map<string, string[]>();

function localImports(root: string, file: string): string[] {
  const key = resolve(root, file);
  let targets = importsByFile.get(key);
  if (!targets) {
    const imports = file.startsWith('web/')
      ? importsOf(root, [file], webFile)
      : importsOf(root, [file]);
    targets = imports
      .map(({ target }) => target)
      .filter((target) => existsSync(resolve(root, target)));
    importsByFile.set(key, targets);
  }
  return targets;
}

export function importClosure(root: string, start: string): Set<string> {
  const seen = new Set([start]),
    queue = [start];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    for (const target of localImports(root, file))
      if (!seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
  }
  return seen;
}

function reaches(root: string, test: string, owner: string): boolean {
  if (!test.endsWith('.swift')) return importClosure(root, test).has(owner);
  const module = SWIFT_MODULE.exec(owner)?.[1];
  return (
    !!module &&
    new RegExp(`^\\s*(?:@testable\\s+)?import\\s+${module}\\s*$`, 'm').test(
      readFileSync(resolve(root, test), 'utf8'),
    )
  );
}

export type FamilyReport = { problems: string[]; families: Family[] };

export function familyProblems(root: string, machineIds: readonly string[]): FamilyReport {
  const file = resolve(root, FAMILIES);
  if (!existsSync(file)) return { problems: [`${FAMILIES} does not exist.`], families: [] };
  const parsed = z.array(family).safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success)
    return {
      problems: [
        `${FAMILIES} is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      ],
      families: [],
    };
  const families = parsed.data,
    problems: string[] = [],
    listed = families.map((f) => f.id),
    audited = auditIds(root);
  for (const id of audited)
    if (!listed.includes(id))
      problems.push(`${id} is in the audit but has no outcome in ${FAMILIES}.`);
  for (const id of listed)
    if (!audited.includes(id)) problems.push(`${id} is in ${FAMILIES} but not in the audit.`);
  for (const id of new Set(listed))
    if (listed.filter((other) => other === id).length > 1)
      problems.push(`${id} is listed twice in ${FAMILIES}.`);
  for (const item of families) {
    if (item.outcome === 'pending')
      problems.push(
        `${item.id} is pending. Trace its writers and recovery, then give it an outcome (D-821).`,
      );
    if (item.outcome === 'machine') {
      for (const id of item.machines)
        if (!machineIds.includes(id)) problems.push(`${item.id}: machine ${id} is not registered.`);
    }
    if (item.outcome !== 'table' && item.outcome !== 'derived') continue;
    const [ownerFile = '', symbol = ''] = item.owner.split('#');
    const ownerPath = resolve(root, ownerFile);
    if (!existsSync(ownerPath)) {
      problems.push(`${item.id}: owner ${ownerFile} does not exist.`);
      continue;
    }
    const exported = ownerFile.endsWith('.swift')
      ? new RegExp(
          `^(?:(?:public|package|internal|final)\\s+)*(?:enum|struct|class|actor|func|let)\\s+${symbol}\\b`,
          'm',
        )
      : new RegExp(
          `\\bexport\\s+(?:async\\s+)?(?:class|function\\*?|const|let)\\s+${symbol}\\b|\\bexport\\s*\\{[^}]*\\b${symbol}\\b[^}]*\\}`,
        );
    if (!exported.test(readFileSync(ownerPath, 'utf8')))
      problems.push(`${item.id}: ${ownerFile} does not export ${symbol}.`);
    for (const test of item.evidence) {
      if (!existsSync(resolve(root, test)))
        problems.push(`${item.id}: evidence ${test} does not exist.`);
      else if (!reaches(root, test, ownerFile))
        problems.push(`${item.id}: evidence ${test} does not exercise ${ownerFile}.`);
    }
  }
  return { problems, families };
}

export function renderFamilies(
  families: readonly Family[],
  link: (ref: string) => string,
): string[] {
  const settled = families.filter((f) => f.outcome !== 'pending').length;
  const out = [
    `## Workflow families (${settled} of ${families.length} settled)`,
    '',
    `The [implicit-state audit](../research/${AUDIT.split('/').pop()}) groups the app's workflows into these families. Each one ends with one outcome (D-821):`,
    '',
    '- `machine`: a registered XState model decides the transitions.',
    '- `table`: an exported table, reducer or guarded protocol enumerates the transitions.',
    '- `derived`: a pure projection of canonical data, with no lifecycle of its own.',
    '- `retired`: the code is gone.',
    '- `pending`: not traced yet.',
  ];
  for (const domain of new Set(families.map((f) => f.domain))) {
    out.push(
      '',
      `### ${domain}`,
      '',
      '| Family | Workflow | Outcome | Where |',
      '|---|---|---|---|',
    );
    for (const f of families.filter((item) => item.domain === domain)) {
      const where =
        f.outcome === 'machine'
          ? f.machines.map((id) => `[\`${id}\`](#${id.replace(/[^a-z0-9-]/g, '')})`).join(', ')
          : f.outcome === 'table' || f.outcome === 'derived'
            ? link(f.owner)
            : f.outcome === 'retired'
              ? f.why
              : '';
      out.push(`| ${f.id} | ${f.name.replace(/\|/g, '\\|')} | ${f.outcome} | ${where} |`);
    }
  }
  out.push('');
  return out;
}
