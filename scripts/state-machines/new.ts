import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const LIFETIMES = [
  'durable-application',
  'durable-worker',
  'local-resource',
  'derived-view',
] as const;
type Lifetime = (typeof LIFETIMES)[number];
export type PlannedFile = { path: string; content: string };
export type Plan = {
  machineId: string;
  files: PlannedFile[];
  registration: string;
  nextSteps: string[];
};

const camel = (s: string) => s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const pascal = (s: string) => camel(s).replace(/^[a-z]/, (c) => c.toUpperCase());
const durable = (lifetime: Lifetime) => lifetime.startsWith('durable');

export function planMachine(
  root: string,
  input: { domain?: string; name?: string; owner?: string; lifetime?: string },
): Plan {
  const { domain, name, owner, lifetime } = input;
  const word = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
  if (!domain || !word.test(domain))
    throw new Error('--domain must be lower-case words joined by hyphens, such as "schedule".');
  if (!name || !word.test(name))
    throw new Error('--name must be lower-case words joined by hyphens, such as "occurrence".');
  if (!lifetime || !(LIFETIMES as readonly string[]).includes(lifetime))
    throw new Error(`--lifetime must be one of: ${LIFETIMES.join(', ')}.`);
  if (!owner || isAbsolute(owner))
    throw new Error(
      '--owner must be a repository-relative path, such as "server/work/schedules/owner.ts" or "web/src/voice/recorder.ts".',
    );
  const ownerPath = relative(root, resolve(root, owner));
  if (
    ownerPath.startsWith('..') ||
    isAbsolute(ownerPath) ||
    ownerPath.split(sep).some((p) => p === 'node_modules' || p.startsWith('.'))
  ) {
    throw new Error(
      `--owner ${owner} must stay inside the repository and outside node_modules and hidden directories.`,
    );
  }
  const posix = ownerPath.split(sep).join('/');
  const web = posix.startsWith('web/');
  if (!/^(?:server\/[^/]+|workers|web\/src)\/.+\.ts$/.test(posix))
    throw new Error('--owner must be a TypeScript module under server/, workers/ or web/src/.');
  const lt = lifetime as Lifetime;
  const machineId = `${domain}.${name}`,
    Name = pascal(name),
    lower = camel(name);
  const dir = dirname(posix) === '.' ? '' : `${dirname(posix)}/`;
  const definition = `${dir}${name}.machine.ts`;
  const testPath = web
    ? `web/test/${dir.slice('web/src/'.length)}${name}-machine.test.ts`
    : `test/${dir.replace(/^server\//, '')}${name}-machine.test.ts`;
  const ownerClass = `${Name}Owner`;
  const definitionImport = web ? `./${name}.machine` : `./${name}.machine.ts`;
  const recovery = durable(lt)
    ? 'Not defined yet. State the row codec, model version and restart behavior, and refuse unsupported rows, before release.'
    : 'Local only. A new instance starts in its initial state and resumes nothing.';

  const definitionSource = `import { initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';

export type ${Name}Event = { type: 'start' } | { type: 'cancel' };
const effects = ['begin'] as const;
export type ${Name}Effect = typeof effects[number];
const refusals = ['not_allowed', 'unsupported_event'] as const;
type Refusal = typeof refusals[number];

function unimplemented(what: string): never {
  throw new Error(\`${machineId}: \${what} is not implemented. Write it and its invariant test before registering.\`);
}

export const ${lower}Machine = setup({
  types: {} as { context: Record<string, never>; events: ${Name}Event },
  guards: {
    canStart: () => unimplemented('guard canStart'),
  },
  actions: {
    applied: () => {},
    refused: (_args, _params: { reason: Refusal }) => {},
    begin: () => {},
  },
}).createMachine({
  id: '${machineId}', initial: 'idle', context: {},
  on: { '*': { actions: { type: 'refused', params: { reason: 'unsupported_event' } } } },
  states: {
    idle: { on: { start: [
      { guard: 'canStart', target: 'active', actions: ['applied', 'begin'] },
      { actions: { type: 'refused', params: { reason: 'not_allowed' } } },
    ] } },
    active: { on: { cancel: { target: 'idle', actions: 'applied' } } },
  },
});

export type ${Name}Snapshot = SnapshotFrom<typeof ${lower}Machine>;
export type ${Name}Decision =
  | { disposition: 'applied'; snapshot: ${Name}Snapshot; effects: ${Name}Effect[] }
  | { disposition: 'refused'; reason: Refusal };

export function initial${Name}Snapshot(): ${Name}Snapshot {
  const [snapshot, actions] = initialTransition(${lower}Machine);
  if (actions.length) throw new Error('${machineId} initialization must not dispatch effects.');
  return snapshot;
}

export function decide${Name}(snapshot: ${Name}Snapshot, event: ${Name}Event): ${Name}Decision {
  const [next, actions] = transition(${lower}Machine, snapshot, event);
  let applied = false;
  const mapped: ${Name}Effect[] = [];
  for (const action of actions) {
    if (action.type === 'refused') {
      const reason = (action.params as { reason?: unknown } | undefined)?.reason;
      if (!(refusals as readonly unknown[]).includes(reason)) throw new Error('${machineId} refused with an undeclared reason.');
      return { disposition: 'refused', reason: reason as Refusal };
    }
    if (action.params !== undefined) throw new Error(\`Unsupported ${machineId} action parameters: \${action.type}.\`);
    if (action.type === 'applied') applied = true;
    else if ((effects as readonly string[]).includes(action.type)) mapped.push(action.type as ${Name}Effect);
    else throw new Error(\`Unsupported ${machineId} action: \${action.type}.\`);
  }
  if (!applied) throw new Error('A ${machineId} event has no declared disposition.');
  return { disposition: 'applied', snapshot: next, effects: mapped };
}

export const ${lower}MachineDescriptor = Object.freeze({
  machineId: '${machineId}', engine: 'xstate-v5', modelVersion: 1,
  owner: '${posix}#${ownerClass}', lifetime: '${lt}',
  source: '${definition}#${lower}Machine',
  invariants: ['${testPath}'],
  recovery: '${recovery}',
} as const);
`;

  const commitBody = durable(lt)
    ? `    throw new Error('${machineId}: the owner does not persist decisions yet.');`
    : '    this.#snapshot = decision.snapshot;';
  const effectBody = `    for (const effect of decision.effects) EFFECTS[effect]();`;
  const ownerSource = `import { decide${Name}, initial${Name}Snapshot } from '${definitionImport}';
import type { ${Name}Decision, ${Name}Effect, ${Name}Event, ${Name}Snapshot } from '${definitionImport}';

const EFFECTS: Record<${Name}Effect, () => void> = {
  begin: () => { throw new Error('${machineId}: effect begin is not implemented.'); },
};

export class ${ownerClass} {
  #snapshot: ${Name}Snapshot = initial${Name}Snapshot();

  dispatch(event: ${Name}Event): ${Name}Decision {
    const decision = decide${Name}(this.#snapshot, event);
    if (decision.disposition !== 'applied') return decision;
    this.#commit(decision);
${effectBody}
    return decision;
  }

  #commit(${durable(lt) ? '_decision' : 'decision'}: Extract<${Name}Decision, { disposition: 'applied' }>): void {
${commitBody}
  }
}
`;

  const ownerFromTest = web
    ? `@/${posix.slice('web/src/'.length).replace(/\.ts$/, '')}`
    : relative(dirname(testPath), posix).split(sep).join('/');
  const testSource = web
    ? `import { expect, it } from 'vitest';
import { ${ownerClass} } from '${ownerFromTest}';

it('${machineId}: states its product invariant', () => {
  const owner = new ${ownerClass}();
  expect(owner.dispatch({ type: 'start' }).disposition).toBe('applied');
  expect.unreachable('Replace this line with an independent invariant of ${machineId}.');
});
`
    : `import test from 'node:test';
import assert from 'node:assert/strict';
import { ${ownerClass} } from '${ownerFromTest.startsWith('.') ? ownerFromTest : `./${ownerFromTest}`}';

test('${machineId}: states its product invariant', () => {
  const owner = new ${ownerClass}();
  assert.equal(owner.dispatch({ type: 'start' }).disposition, 'applied');
  assert.fail('Replace this line with an independent invariant of ${machineId}.');
});
`;

  const fromRegistry = relative('scripts/state-machines', definition).split(sep).join('/');
  const registration = `import { ${lower}MachineDescriptor } from '${fromRegistry}';
  {
    descriptor: ${lower}MachineDescriptor,
    importers: ['${posix}'],
    lifecycleWrites: [],
  },`;
  return {
    machineId,
    files: [
      { path: definition, content: definitionSource },
      { path: posix, content: ownerSource },
      { path: testPath, content: testSource },
    ],
    registration,
    nextSteps: [
      'Replace the example states, guard and effect with the real lifecycle. Keep every guard and effect named.',
      `Make ${testPath} state an independent invariant and pass.`,
      `Register the descriptor: add the import and entry below to scripts/state-machines/registry.ts.${durable(lt) ? ' Declare each SQL lifecycle column.' : ''}`,
      'If this model settles an audited family, set its outcome in scripts/state-machines/families.json.',
      'Run npm run machines:catalog, then npm run check:state-machines, and commit the regenerated catalog.',
    ],
  };
}

export function writePlan(root: string, plan: Plan): void {
  const existing = plan.files.filter((f) => existsSync(resolve(root, f.path))).map((f) => f.path);
  if (existing.length)
    throw new Error(
      `Refusing to overwrite existing files; nothing was written: ${existing.join(', ')}`,
    );
  for (const file of plan.files) {
    mkdirSync(dirname(resolve(root, file.path)), { recursive: true });
    writeFileSync(resolve(root, file.path), file.content, { flag: 'wx' });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  try {
    const { values } = parseArgs({
      options: {
        domain: { type: 'string' },
        name: { type: 'string' },
        owner: { type: 'string' },
        lifetime: { type: 'string' },
        write: { type: 'boolean', default: false },
      },
      strict: true,
    });
    const plan = planMachine(root, values);
    const existing = plan.files.filter((f) => existsSync(resolve(root, f.path))).map((f) => f.path);
    if (existing.length)
      throw new Error(
        `Refusing to overwrite existing files; nothing was written: ${existing.join(', ')}`,
      );
    if (values.write) writePlan(root, plan);
    console.log(
      values.write
        ? `Wrote ${plan.machineId}:`
        : `Dry run for ${plan.machineId}. Nothing was written. Add --write to create these files.`,
    );
    for (const file of plan.files)
      console.log(values.write ? `  ${file.path}` : `\n--- ${file.path}\n${file.content}`);
    console.log(
      `\nRegistration for scripts/state-machines/registry.ts:\n${plan.registration}\n\nNext steps:\n${plan.nextSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    );
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
