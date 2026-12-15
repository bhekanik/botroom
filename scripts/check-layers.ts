import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve, sep } from 'node:path';
import { z } from 'zod';

const here = fileURLToPath(new URL('../', import.meta.url));
const BASELINE = 'scripts/layers-baseline.json';
export const MAX_LINES = 500;

export const LAYER_ORDER: readonly string[] = [
  'contracts',
  'workers/protocol',
  'access',
  'trust',
  'store',
  'vault',
  'spend',
  'models',
  'connectors',
  'computers',
  'tools',
  'voice',
  'pages',
  'skills',
  'bots',
  'identity',
  'notifications',
  'execution',
  'policy',
  'conversation',
  'work',
  'memory',
  'groups',
  'doctor',
  'application',
  'http',
  'runtime',
  'entry',
];

const CODE = /\.(?:mjs|ts|mts)$/;
const GENERATED = /\.generated\.|\.d\.mts$/;
const IMPORT =
  /(?:^|[\s;}])(import|export)\s+(type\s+)?(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

export type Import = { file: string; target: string; typeOnly: boolean };
export type Resolver = (root: string, file: string, specifier: string) => string | null;
export type Layers = {
  folderOf: (path: string) => string;
  judged: (target: string) => boolean;
  allowed: (from: string, into: string) => boolean;
  indexOf: (target: string) => string | null;
  ownEntry?: (target: string) => boolean;
};
const BaselineSchema = z.strictObject({
  upward: z.array(z.string().min(1)),
  oversize: z.array(z.string().min(1)),
  javascript: z.array(z.string().min(1)),
});
export type Baseline = z.infer<typeof BaselineSchema>;

export function* sources(root: string, directory: string, code: RegExp = CODE): Generator<string> {
  for (const entry of readdirSync(resolve(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') yield* sources(root, path, code);
    } else if (code.test(entry.name)) yield path;
  }
}

export function backendFiles(root: string): string[] {
  const files = ['server', 'workers'].flatMap((directory) =>
    existsSync(resolve(root, directory)) ? [...sources(root, directory)] : [],
  );
  if (existsSync(resolve(root, 'server.mjs'))) files.push('server.mjs');
  return files.sort();
}

export function folderOf(path: string): string {
  const parts = path.split('/');
  if (path === 'server.mjs') return 'entry';
  if (parts[0] === 'server') return parts.length > 2 ? parts[1]! : 'entry';
  if (parts[0] === 'workers') return parts[1] === 'protocol' ? 'workers/protocol' : 'workers';
  return parts[0]!;
}

export const below = (order: readonly string[], from: string, into: string): boolean =>
  order.includes(from) && order.includes(into) && order.indexOf(into) < order.indexOf(from);

const relativeFile: Resolver = (root, file, specifier) =>
  /^\.{1,2}\//.test(specifier)
    ? relative(root, resolve(dirname(resolve(root, file)), specifier))
        .split(sep)
        .join('/')
    : null;

const BACKEND: Layers = {
  folderOf,
  judged: (target) =>
    /^(?:server|workers|contracts|scripts|evals|ops|test)\/|^server\.mjs$/.test(target),
  allowed: (from, into) =>
    from === 'workers'
      ? into === 'workers/protocol' || into === 'contracts'
      : into !== 'workers' && below(LAYER_ORDER, from, into),
  indexOf: (target) =>
    target.startsWith('server/')
      ? `server/${folderOf(target)}/index.ts`
      : target.startsWith('contracts/')
        ? 'contracts/index.ts'
        : null,
};

export function importsOf(
  root: string,
  files: readonly string[],
  resolveFile: Resolver = relativeFile,
): Import[] {
  const found: Import[] = [];
  for (const file of files) {
    const code = readFileSync(resolve(root, file), 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
      .join('\n');
    for (const match of code.matchAll(IMPORT)) {
      const target = resolveFile(root, file, (match[3] ?? match[4])!);
      if (target !== null) found.push({ file, target, typeOnly: !!match[2] });
    }
  }
  return found;
}

export function upwardImports(imports: readonly Import[], layers: Layers = BACKEND): string[] {
  const found = new Set<string>();
  for (const { file, target } of imports) {
    const from = layers.folderOf(file),
      into = layers.folderOf(target);
    if (from === into || !layers.judged(target)) continue;
    if (!layers.allowed(from, into)) found.add(`${file} -> ${target}`);
  }
  return [...found].sort();
}

export function entryProblems(
  root: string,
  imports: readonly Import[],
  layers: Layers = BACKEND,
): string[] {
  const found = new Set<string>();
  for (const { file, target } of imports) {
    const index = layers.indexOf(target);
    if (
      layers.folderOf(file) === layers.folderOf(target) ||
      index === null ||
      layers.ownEntry?.(target)
    )
      continue;
    if (target !== index && existsSync(resolve(root, index)))
      found.add(
        `${file} imports ${target}; import ${index} instead, and export the name there if other folders may use it`,
      );
  }
  return [...found].sort();
}

export function fileLoops(files: readonly string[], imports: readonly Import[]): string[][] {
  const next = new Map<string, string[]>(files.map((file) => [file, []]));
  for (const { file, target, typeOnly } of imports)
    if (!typeOnly && next.has(target)) next.get(file)!.push(target);
  const state = new Map<string, { index: number; low: number; open: boolean }>();
  const stack: string[] = [],
    loops: string[][] = [];
  let counter = 0;
  const visit = (file: string) => {
    const own = { index: counter, low: counter, open: true };
    counter += 1;
    state.set(file, own);
    stack.push(file);
    for (const target of next.get(file)!) {
      const seen = state.get(target);
      if (!seen) {
        visit(target);
        own.low = Math.min(own.low, state.get(target)!.low);
      } else if (seen.open) own.low = Math.min(own.low, seen.index);
    }
    if (own.low !== own.index) return;
    const group: string[] = [];
    for (;;) {
      const member = stack.pop()!;
      state.get(member)!.open = false;
      group.push(member);
      if (member === file) break;
    }
    if (group.length > 1 || next.get(file)!.includes(file)) loops.push(group.sort());
  };
  for (const file of files) if (!state.has(file)) visit(file);
  return loops;
}

export function oversize(root: string, files: readonly string[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const file of files) {
    if (GENERATED.test(file)) continue;
    const text = readFileSync(resolve(root, file), 'utf8');
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    if (lines > MAX_LINES) found.set(file, lines);
  }
  return found;
}

export function measure(root: string): Omit<Baseline, 'oversize'> & {
  oversize: Map<string, number>;
  loops: string[][];
  entry: string[];
} {
  const files = backendFiles(root),
    imports = importsOf(root, files);
  return {
    upward: upwardImports(imports),
    oversize: oversize(root, files),
    javascript: files.filter((file) => file.startsWith('server/') && file.endsWith('.mjs')),
    loops: fileLoops(files, imports),
    entry: entryProblems(root, imports),
  };
}

export const listProblems = (
  found: readonly string[],
  baseline: readonly string[],
  added: (entry: string) => string,
  key: string,
  file: string = BASELINE,
) => [
  ...found.filter((entry) => !baseline.includes(entry)).map(added),
  ...baseline
    .filter((entry) => !found.includes(entry))
    .map((entry) => `fixed, so remove it from "${key}" in ${file}: ${entry}`),
];

export function layerProblems(found: ReturnType<typeof measure>, baseline: Baseline): string[] {
  return [
    ...found.loops.map((loop) => `files import each other in a loop: ${loop.join(', ')}`),
    ...found.entry,
    ...listProblems(
      found.upward,
      baseline.upward,
      (entry) =>
        `import points upward or into workers/: ${entry}. Move the name to the lower folder, or pass it in from runtime/`,
      'upward',
    ),
    ...listProblems(
      found.javascript,
      baseline.javascript,
      (entry) => `new JavaScript file under server/: ${entry}. Write it as .ts`,
      'javascript',
    ),
    ...listProblems(
      [...found.oversize.keys()],
      baseline.oversize,
      (file) =>
        `${file} has ${found.oversize.get(file)} lines; the limit is ${MAX_LINES}. Split it by job`,
      'oversize',
    ),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = measure(here);
  if (process.argv.includes('--write-baseline')) {
    writeFileSync(
      resolve(here, BASELINE),
      `${JSON.stringify({ upward: found.upward, oversize: [...found.oversize.keys()], javascript: found.javascript }, null, 2)}\n`,
    );
  } else {
    const baseline = BaselineSchema.parse(
      JSON.parse(readFileSync(resolve(here, BASELINE), 'utf8')),
    );
    const problems = layerProblems(found, baseline);
    if (problems.length) throw new Error(`Layer problems:\n${problems.join('\n')}`);
    console.log(
      `Layers hold: ${found.upward.length} upward imports, ${found.oversize.size} files over ${MAX_LINES} lines and ${found.javascript.length} JavaScript files under server/, all in the baseline (it may only shrink). No file loop.`,
    );
  }
}
