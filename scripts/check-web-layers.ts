import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  MAX_LINES,
  below,
  entryProblems,
  fileLoops,
  importsOf,
  listProblems,
  oversize,
  sources,
  upwardImports,
  type Layers,
  type Resolver,
} from './check-layers.ts';

const here = fileURLToPath(new URL('../', import.meta.url));
const BASELINE = 'scripts/web-layers-baseline.json';
const SRC = 'web/src';
const UI = `${SRC}/components/ui`;
const ZOD_CONFIG = `${SRC}/lib/zod-config.ts`;
const LAZY_SURFACE = `${SRC}/lib/lazy-surface.tsx`;

export const WEB_LAYER_ORDER: readonly string[] = [
  'contracts',
  'lib',
  'components',
  'shortcuts',
  'faces',
  'data',
  'transcript',
  'live',
  'routes',
  'workspace-context',
  'forms',
  'pwa',
  'notifications',
  'auth',
  'models',
  'sharing',
  'search',
  'bot-pages',
  'doctor',
  'dream',
  'voice',
  'activity',
  'web-search',
  'app-connections',
  'trust',
  'decision-cards',
  'world',
  'palette',
  'panel',
  'chat',
  'groups',
  'settings',
  'pages-shell',
  'app',
  'entry',
];

const CODE = /\.tsx?$/;
const TEST = /\.test\.tsx?$/;
const ENDINGS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

const BaselineSchema = z.strictObject({
  upward: z.array(z.string().min(1)),
  oversize: z.array(z.string().min(1)),
});
export type WebBaseline = z.infer<typeof BaselineSchema>;

export function webFiles(root: string): string[] {
  return [...sources(root, SRC, CODE)].filter((file) => !TEST.test(file)).sort();
}

export function webFolderOf(path: string): string {
  const parts = path.split('/');
  if (!path.startsWith(`${SRC}/`)) return parts[0]!;
  return parts.length > 3 ? parts[2]! : 'entry';
}

export const webFile: Resolver = (root, file, specifier) => {
  const base = specifier.startsWith('@/')
    ? resolve(root, SRC, specifier.slice(2))
    : /^\.{1,2}\//.test(specifier)
      ? resolve(dirname(resolve(root, file)), specifier)
      : null;
  if (base === null) return null;
  const found = ENDINGS.map((ending) => `${base}${ending}`).find(
    (path) => CODE.test(path) && existsSync(path) && statSync(path).isFile(),
  );
  return found ? relative(root, found).split(sep).join('/') : null;
};

const WEB: Layers = {
  folderOf: webFolderOf,
  judged: () => true,
  allowed: (from, into) => below(WEB_LAYER_ORDER, from, into),
  indexOf: (target) =>
    target.startsWith(`${SRC}/`) && webFolderOf(target) !== 'entry'
      ? `${SRC}/${webFolderOf(target)}/index.ts`
      : null,
  ownEntry: (target) =>
    target.startsWith(`${UI}/`) || target === ZOD_CONFIG || target === LAZY_SURFACE,
};

export function measureWeb(root: string) {
  const files = webFiles(root),
    imports = importsOf(root, files, webFile);
  return {
    upward: upwardImports(imports, WEB),
    loops: fileLoops(files, imports),
    oversize: oversize(root, files),
    entry: entryProblems(root, imports, WEB),
  };
}

export function webLayerProblems(
  found: ReturnType<typeof measureWeb>,
  baseline: WebBaseline,
): string[] {
  return [
    ...found.loops.map(
      (loop) =>
        `files import each other in a loop: ${loop.join(', ')}. An inline import('./x').Type counts as an import; write import type`,
    ),
    ...found.entry,
    ...listProblems(
      found.upward,
      baseline.upward,
      (entry) =>
        `import points upward or out of web/src/: ${entry}. Move the name to a lower folder, or pass it in from app/`,
      'upward',
      BASELINE,
    ),
    ...listProblems(
      [...found.oversize.keys()],
      baseline.oversize,
      (file) =>
        `${file} has ${found.oversize.get(file)} lines; the limit is ${MAX_LINES}. Split it by job`,
      'oversize',
      BASELINE,
    ),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = measureWeb(here);
  if (process.argv.includes('--write-baseline')) {
    writeFileSync(
      resolve(here, BASELINE),
      `${JSON.stringify({ upward: found.upward, oversize: [...found.oversize.keys()] }, null, 2)}\n`,
    );
  } else {
    const baseline = BaselineSchema.parse(
      JSON.parse(readFileSync(resolve(here, BASELINE), 'utf8')),
    );
    const problems = webLayerProblems(found, baseline);
    if (problems.length) throw new Error(`Web layer problems:\n${problems.join('\n')}`);
    console.log(
      `Web layers hold: ${found.upward.length} upward imports and ${found.oversize.size} files over ${MAX_LINES} lines, all in the baseline (it may only shrink), and no loop between files.`,
    );
  }
}
