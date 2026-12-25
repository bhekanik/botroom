import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const PORT_NAME = /\b([A-Z][A-Z0-9_]*?)(?:_CONTROL)?_PORTS?\b/g;
const LOCAL_IMPORT = /from\s+'(\.\/[^']+)'/g;
const NAMED_SPEC = /\.spec\.ts(?::\d+){0,2}$/;

export const portKey = (fixtureName: string) => fixtureName.toUpperCase().replaceAll('-', '_');

function specFilter(arg: string): RegExp | null {
  try {
    return new RegExp(arg.replace(/(?::\d+){1,2}$/, ''), 'i');
  } catch {
    return null;
  }
}

export function namedSpecs(args: readonly string[], specs: readonly string[]): string[] | null {
  const words = args.filter((arg) => !arg.startsWith('-'));
  if (!words.some((word) => NAMED_SPEC.test(word))) return null;
  const filters = words.map(specFilter);
  if (filters.includes(null)) return null;
  const named = specs.filter((spec) => filters.some((filter) => filter!.test(spec)));
  return named.length ? named : null;
}

function portNames(file: string, seen = new Set<string>()): Set<string> {
  const names = new Set<string>();
  if (seen.has(file) || !existsSync(file)) return names;
  seen.add(file);
  const source = readFileSync(file, 'utf8');
  for (const [, name] of source.matchAll(PORT_NAME)) names.add(name!);
  for (const [, path] of source.matchAll(LOCAL_IMPORT)) {
    const target = resolve(dirname(file), path!);
    for (const name of portNames(target.endsWith('.ts') ? target : `${target}.ts`, seen)) {
      names.add(name);
    }
  }
  return names;
}

export function neededFixtures(
  args: readonly string[],
  keys: readonly string[],
  directory: string,
): Set<string> | null {
  const specs = readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.spec.ts'))
    .map((name) => join(directory, name));
  const named = namedSpecs(args, specs);
  if (!named) return null;
  const needed = new Set(['MAIN']);
  for (const spec of named) {
    for (const name of portNames(spec)) {
      if (!keys.includes(name)) {
        console.log(`e2e fixtures: ${relative(directory, spec)} names an unknown port, ${name}`);
        return null;
      }
      needed.add(name);
    }
  }
  return needed;
}
