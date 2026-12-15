import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { familyProblems, renderFamilies, type Family } from './state-machines/families.ts';

export const CATALOG = 'docs/state-machines/README.md';
export const BASELINE = 'scripts/state-machines/writers-baseline.json';
export const REGISTRY = 'scripts/state-machines/registry.ts';
const SOURCE = /\.(mjs|cjs|js|ts|tsx)$/;
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'docs',
  'evidence',
  'apple',
  'public-research',
]);
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g;

type Descriptor = {
  machineId: string;
  engine: string;
  modelVersion: number;
  owner: string;
  lifetime: string;
  source: string;
  invariants: readonly string[];
  recovery: string;
};
type Entry = {
  descriptor: Descriptor;
  importers: readonly string[];
  lifecycleWrites: readonly { table: string; columns: readonly string[] }[];
};
type Ref =
  | string
  | { type?: unknown; params?: unknown }
  | (((...args: never[]) => unknown) & { type?: unknown });
type TransitionDef = {
  eventType: string | null;
  target?: readonly NodeLike[];
  guard?: Ref;
  actions: readonly Ref[];
};
type NodeLike = {
  key: string;
  id: string;
  path: readonly string[];
  type: string;
  states: Record<string, NodeLike>;
  transitions: Map<string, TransitionDef[]>;
  always?: TransitionDef[];
  entry: readonly Ref[];
  exit: readonly Ref[];
  initial?: { target: readonly NodeLike[] };
};
type MachineLike = {
  id: string;
  root: NodeLike;
  implementations: { actions: Record<string, unknown>; guards: Record<string, unknown> };
};
export type Loaded = { entry: Entry; machine: MachineLike; descriptorExport: string };

const isTest = (file: string) =>
  /^(test|web\/test|web\/e2e)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
const stripExt = (file: string) => file.replace(/\.(mjs|cjs|js|ts|tsx)$/, '');
const fileOf = (ref: string) => ref.split('#')[0] as string;
const symbolOf = (ref: string) => ref.split('#')[1];

export function* sourceFiles(root: string, directory = ''): Generator<string> {
  for (const entry of readdirSync(resolve(root, directory || '.'), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (path === 'test/fixtures') continue;
    if (entry.isDirectory()) yield* sourceFiles(root, path);
    else if (SOURCE.test(entry.name)) yield path;
  }
}

export async function loadRegistry(
  root: string,
): Promise<{ entries: Entry[]; loaded: Loaded[]; problems: string[] }> {
  const problems: string[] = [];
  let entries: Entry[];
  try {
    entries = [
      ...(await import(pathToFileURL(resolve(root, REGISTRY)).href)).stateMachineRegistry,
    ] as Entry[];
  } catch (error) {
    return {
      entries: [],
      loaded: [],
      problems: [`The registry ${REGISTRY} does not load: ${(error as Error).message}`],
    };
  }
  const loaded: Loaded[] = [];
  const ids = new Set<string>();
  for (const entry of entries) {
    const d = entry.descriptor,
      at = `${d.machineId}:`;
    if (ids.has(d.machineId)) problems.push(`${at} machineId is registered twice.`);
    ids.add(d.machineId);
    for (const [field, ref] of [
      ['owner', d.owner],
      ['source', d.source],
      ...d.invariants.map((p) => ['invariant', p]),
      ...entry.importers.map((p) => ['importer', p]),
    ] as const) {
      if (!existsSync(resolve(root, fileOf(ref))))
        problems.push(`${at} ${field} ${ref} does not exist.`);
    }
    if (!entry.importers.includes(fileOf(d.owner)))
      problems.push(`${at} the owner ${fileOf(d.owner)} must be a declared importer.`);
    const ownerSymbol = symbolOf(d.owner);
    if (
      ownerSymbol &&
      existsSync(resolve(root, fileOf(d.owner))) &&
      !new RegExp(`\\b(class|function|const|let)\\s+${ownerSymbol}\\b`).test(
        readFileSync(resolve(root, fileOf(d.owner)), 'utf8'),
      )
    ) {
      problems.push(`${at} the owner ${d.owner} does not define ${ownerSymbol}.`);
    }
    if (!existsSync(resolve(root, fileOf(d.source)))) continue;
    let module: Record<string, unknown>;
    try {
      module = await import(pathToFileURL(resolve(root, fileOf(d.source))).href);
    } catch (error) {
      problems.push(`${at} ${fileOf(d.source)} does not load: ${(error as Error).message}`);
      continue;
    }
    const machine = module[symbolOf(d.source) as string] as MachineLike | undefined;
    if (!machine || typeof machine !== 'object' || !machine.root || !machine.implementations) {
      problems.push(`${at} ${d.source} is not an exported XState machine.`);
      continue;
    }
    if (machine.id !== d.machineId)
      problems.push(`${at} the machine's id is ${machine.id}, not ${d.machineId}.`);
    const descriptorExport = Object.entries(module).find(
      ([, value]) => value === d || isDeepStrictEqual(value, d),
    )?.[0];
    if (!descriptorExport) {
      problems.push(
        `${at} ${fileOf(d.source)} does not export this descriptor beside the definition.`,
      );
      continue;
    }
    loaded.push({ entry, machine, descriptorExport });
  }
  return { entries, loaded, problems };
}

const refName = (ref: Ref | undefined): string | null => {
  if (ref === undefined) return null;
  if (typeof ref === 'string') return ref;
  if (typeof ref === 'function')
    return typeof ref.type === 'string' && ref.type.startsWith('xstate.') ? ref.type : 'inline';
  return typeof ref.type === 'string' ? ref.type : 'inline';
};
const actionLabel = (ref: Ref): string => {
  const name = refName(ref) as string;
  if (name === 'xstate.assign') return 'assign';
  if (typeof ref === 'object' && ref.params && typeof ref.params === 'object') {
    return `${name}(${Object.entries(ref.params)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(', ')})`;
  }
  return name;
};

function* nodes(node: NodeLike): Generator<NodeLike> {
  yield node;
  for (const child of Object.values(node.states)) yield* nodes(child);
}
function* transitionsOf(node: NodeLike): Generator<TransitionDef> {
  for (const list of node.transitions.values()) yield* list;
  if (node.always) yield* node.always;
}

export function implementationProblems({ entry, machine }: Loaded): string[] {
  const problems: string[] = [],
    at = `${entry.descriptor.machineId}:`;
  const { actions, guards } = machine.implementations;
  const check = (ref: Ref, kind: 'guard' | 'action', where: string) => {
    const name = refName(ref) as string;
    if (name === 'inline')
      problems.push(`${at} ${where} uses an unnamed ${kind}. Declare it by name in setup().`);
    else if (name.startsWith('xstate.')) {
      if (kind === 'guard')
        problems.push(`${at} ${where} uses a combinator guard ${name}; name the composed guard.`);
    } else if (!Object.hasOwn(kind === 'guard' ? guards : actions, name))
      problems.push(`${at} ${where} names ${kind} ${name} without an implementation.`);
  };
  for (const node of nodes(machine.root)) {
    for (const ref of node.entry) check(ref, 'action', `${node.id} entry`);
    for (const ref of node.exit) check(ref, 'action', `${node.id} exit`);
    for (const t of transitionsOf(node)) {
      const where = `${node.id} on ${t.eventType ?? 'always'}`;
      if (t.guard !== undefined) check(t.guard, 'guard', where);
      for (const ref of t.actions) check(ref, 'action', where);
    }
  }
  return problems;
}

const mermaidId = (node: NodeLike) => node.path.map((p) => p.replace(/[^\w]/g, '_')).join('__');
const cell = (text: string) => text.replace(/\|/g, '\\|');

function renderDiagram(root: NodeLike): string[] {
  const lines = ['```mermaid', 'stateDiagram-v2'];
  const seen = new Set<string>();
  const walk = (node: NodeLike, indent: string) => {
    const children = Object.values(node.states);
    if (!children.length) return;
    const initial = node.initial?.target[0];
    if (initial) lines.push(`${indent}[*] --> ${mermaidId(initial)}`);
    for (const child of children) {
      if (Object.keys(child.states).length) {
        lines.push(`${indent}state ${mermaidId(child)} {`);
        walk(child, `${indent}  `);
        lines.push(`${indent}}`);
      } else if (mermaidId(child) !== child.key)
        lines.push(`${indent}state "${child.key}" as ${mermaidId(child)}`);
    }
    for (const child of children) {
      for (const t of transitionsOf(child)) {
        for (const target of t.target ?? []) {
          const guard = refName(t.guard);
          const line = `${indent}${mermaidId(child)} --> ${mermaidId(target)} : ${t.eventType ?? 'always'}${guard ? ` [${guard}]` : ''}`;
          if (!seen.has(line)) {
            seen.add(line);
            lines.push(line);
          }
        }
      }
    }
  };
  walk(root, '  ');
  lines.push('```');
  return lines;
}

export function renderCatalog(
  root: string,
  loaded: readonly Loaded[],
  families: readonly Family[],
): string {
  const link = (ref: string) => {
    const file = fileOf(ref),
      symbol = symbolOf(ref);
    return `[\`${file}\`](${relative(resolve(root, dirname(CATALOG)), resolve(root, file))})${symbol ? ` \`${symbol}\`` : ''}`;
  };
  const out = [
    '# Registered state machines',
    '',
    '<!-- Generated by `npm run machines:catalog` from scripts/state-machines/registry.ts and the XState definitions. Do not edit by hand. -->',
    '',
    `This catalog lists the lifecycle models registered under [chapter 33](../blueprint/33-state-machines.md).`,
    'The check `npm run check:state-machines` fails when this file differs from the definitions.',
    'Registering a model does not convert its whole domain. Other writers and recovery paths in that domain still need their own review.',
    '',
    '## Diagram limits',
    '',
    '- A diagram shows states and the transitions that change state. A transition without a target stays in the same state. It appears only in the transition table.',
    '- An edge label is `event [guard]`. Guards run in the table order, and the first passing guard wins. A diagram does not show that order.',
    '- Handlers on the machine root apply in every state that does not handle the event itself. The table lists them under `(any state)`.',
    '- The graph cannot enumerate data. It does not show context values, revisions, attempt numbers or deadlines.',
    '- The graph does not prove authorization, cross-owner rules, races, restarts or resource cleanup. The invariant tests prove those.',
    '',
    `## Registered models (${loaded.length})`,
    '',
    '| Machine | Engine | Model version | Lifetime | Owner |',
    '|---|---|---|---|---|',
    ...loaded.map(
      ({ entry: { descriptor: d } }) =>
        `| [\`${d.machineId}\`](#${d.machineId.replace(/[^a-z0-9-]/g, '')}) | ${d.engine} | ${d.modelVersion} | ${d.lifetime} | ${link(d.owner)} |`,
    ),
  ];
  for (const item of loaded) {
    const { descriptor: d, importers, lifecycleWrites } = item.entry,
      rootNode = item.machine.root;
    out.push(
      '',
      `## ${d.machineId}`,
      '',
      `- Source: ${link(d.source)}, descriptor \`${item.descriptorExport}\``,
      `- Owner: ${link(d.owner)}`,
      `- Engine: ${d.engine}. Model version: ${d.modelVersion}. Lifetime: ${d.lifetime}.`,
      `- Recovery: ${d.recovery}`,
      `- Permitted importers of the definition: ${importers.map((p) => link(p)).join(', ')}`,
      `- Lifecycle writes outside the owner: ${lifecycleWrites.length ? `refused for ${lifecycleWrites.map((w) => `\`${w.table}.${w.columns.join('/')}\``).join(', ')}` : "none declared. The owner holds this model's state in memory."}`,
      `- Invariant evidence: ${d.invariants.map((p) => link(p)).join(', ')}`,
      `- Guards: ${
        Object.keys(item.machine.implementations.guards)
          .map((n) => `\`${n}\``)
          .join(', ') || 'none'
      }`,
      `- Actions: ${
        Object.keys(item.machine.implementations.actions)
          .map((n) => `\`${n}\``)
          .join(', ') || 'none'
      }`,
      '',
      ...renderDiagram(rootNode),
      '',
      '| State | Event | Guard | Target | Actions |',
      '|---|---|---|---|---|',
    );
    for (const node of nodes(rootNode)) {
      const state = node === rootNode ? '(any state)' : node.path.join('.');
      for (const t of transitionsOf(node)) {
        out.push(
          `| ${cell(state)} | ${cell(t.eventType ?? 'always')} | ${cell(refName(t.guard) ?? '')} | ${cell((t.target ?? []).map((n) => n.path.join('.')).join(', ') || '(stays)')} | ${cell(t.actions.map(actionLabel).join(', '))} |`,
        );
      }
    }
  }
  out.push('', ...renderFamilies(families, link));
  return out.join('\n');
}

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

function lifecycleWriteSites(text: string, table: string, columns: readonly string[]): number[] {
  const name = `["'\`\\[]?${table}["'\`\\]]?`,
    col = new RegExp(`(^|[\\s,(])["'\`\\[]?(${columns.join('|')})["'\`\\]]?\\s*(=|,|\\)|$)`, 'i');
  const sites: number[] = [];
  for (const m of text.matchAll(
    new RegExp(
      `\\bUPDATE\\s+(?:OR\\s+\\w+\\s+)?${name}\\s+SET\\b([\\s\\S]*?)(?:\\bWHERE\\b|\\bRETURNING\\b|['"\`;]|$)`,
      'gi',
    ),
  )) {
    const clause = m[1] as string;
    if (col.test(clause) || clause.includes('${')) sites.push(lineAt(text, m.index));
  }
  for (const m of text.matchAll(
    new RegExp(
      `\\b(?:INSERT(?:\\s+OR\\s+\\w+)?|REPLACE)\\s+INTO\\s+${name}(\\s*\\(([^)]*)\\))?`,
      'gi',
    ),
  )) {
    const list = m[2];
    if (list === undefined || col.test(list) || list.includes('${'))
      sites.push(lineAt(text, m.index));
  }
  return sites;
}

function resolveImport(file: string, specifier: string, root: string): string | null {
  let target: string;
  if (specifier.startsWith('.')) target = relative(root, resolve(root, dirname(file), specifier));
  else if (specifier.startsWith('@/') && file.startsWith('web/'))
    target = `web/src/${specifier.slice(2)}`;
  else return null;
  return stripExt(target.split('?')[0] as string);
}

export async function stateMachineProblems(
  root: string,
): Promise<{ problems: string[]; catalog: string; loaded: Loaded[]; families: Family[] }> {
  const { entries, loaded, problems } = await loadRegistry(root);
  for (const item of loaded) problems.push(...implementationProblems(item));
  const { problems: familyIssues, families } = familyProblems(
    root,
    entries.map((e) => e.descriptor.machineId),
  );
  problems.push(...familyIssues);
  const catalog = renderCatalog(root, loaded, families);
  const files = [...sourceFiles(root)];
  const registeredSources = new Set(entries.map((e) => fileOf(e.descriptor.source)));
  const baselinePath = resolve(root, BASELINE);
  const baseline: string[] = existsSync(baselinePath)
    ? JSON.parse(readFileSync(baselinePath, 'utf8'))
    : [];
  const writers = new Set<string>();
  for (const file of files) {
    const text = readFileSync(resolve(root, file), 'utf8');
    if (
      !isTest(file) &&
      !file.startsWith('scripts/state-machines/') &&
      file !== 'scripts/check-state-machines.ts' &&
      (/\.machine\.(mjs|cjs|js|ts|tsx)$/.test(file) || /\bmachineId\s*:\s*['"]/.test(text)) &&
      !registeredSources.has(file)
    ) {
      problems.push(`${file} declares a state machine that ${REGISTRY} does not register.`);
    }
    for (const entry of entries) {
      const definition = stripExt(fileOf(entry.descriptor.source));
      for (const m of text.matchAll(SPECIFIER)) {
        if (resolveImport(file, m[2] as string, root) !== definition) continue;
        if (file === REGISTRY) {
          const names = [
            ...text.matchAll(
              new RegExp(
                `import\\s*\\{([^}]*)\\}\\s*from\\s*(['"])${(m[2] as string).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\2`,
                'g',
              ),
            ),
          ].flatMap((i) =>
            (i[1] as string)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          );
          const allowed = loaded.find((l) => l.entry === entry)?.descriptorExport;
          if (!names.length || names.some((n) => n !== allowed))
            problems.push(
              `${REGISTRY} may import only the descriptor of ${entry.descriptor.machineId}.`,
            );
        } else if (!entry.importers.includes(file)) {
          problems.push(
            `${file}:${lineAt(text, m.index)} imports ${fileOf(entry.descriptor.source)}, but only its owner ${fileOf(entry.descriptor.owner)} and declared tests may. Route the change through the owner.`,
          );
        }
      }
    }
    if (isTest(file)) continue;
    for (const entry of entries) {
      if (file === fileOf(entry.descriptor.owner)) continue;
      for (const write of entry.lifecycleWrites) {
        const sites = lifecycleWriteSites(text, write.table, write.columns);
        if (!sites.length) continue;
        const key = `${entry.descriptor.machineId} ${file} ${write.table}`;
        writers.add(key);
        if (!baseline.includes(key))
          problems.push(
            `${file}:${sites.join(',')} writes ${write.table}.${write.columns.join('/')} outside its owner ${fileOf(entry.descriptor.owner)}. Route the write through the owner.`,
          );
      }
    }
  }
  for (const entry of entries) {
    for (const importer of entry.importers) {
      if (importer === REGISTRY || !existsSync(resolve(root, importer))) continue;
      const text = readFileSync(resolve(root, importer), 'utf8');
      if (
        ![...text.matchAll(SPECIFIER)].some(
          (m) =>
            resolveImport(importer, m[2] as string, root) ===
            stripExt(fileOf(entry.descriptor.source)),
        )
      ) {
        problems.push(
          `${entry.descriptor.machineId}: declared importer ${importer} no longer imports the definition. Remove it from the registry.`,
        );
      }
    }
  }
  for (const key of baseline)
    if (!writers.has(key))
      problems.push(
        `Writer baseline entry "${key}" no longer matches a write. Remove it; the baseline only shrinks.`,
      );
  const catalogPath = resolve(root, CATALOG);
  if (!existsSync(catalogPath) || readFileSync(catalogPath, 'utf8') !== catalog)
    problems.push(`${CATALOG} is stale. Run npm run machines:catalog and commit the result.`);
  return { problems, catalog, loaded, families };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  if (process.argv.includes('--write')) {
    const { catalog } = await stateMachineProblems(root);
    mkdirSync(dirname(resolve(root, CATALOG)), { recursive: true });
    writeFileSync(resolve(root, CATALOG), catalog);
    console.log(`Wrote ${CATALOG}.`);
  }
  const { problems, loaded, families } = await stateMachineProblems(root);
  if (problems.length) {
    console.error(`State machine problems:\n${problems.join('\n')}`);
    process.exit(1);
  }
  const pending = families.filter((f) => f.outcome === 'pending').length;
  console.log(
    `State machines hold: ${loaded.length} registered models, owners and catalog current. ${families.length - pending} of ${families.length} workflow families settled, ${pending} pending.`,
  );
}
