import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { namedSpecs, neededFixtures, portKey } from '../../e2e/needed-fixtures';

const journeys = join(import.meta.dirname, '../../e2e');
const SPECS = ['/w/e2e/groups.spec.ts', '/w/e2e/rung1.spec.ts', '/w/e2e/voice.spec.ts'];
let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'needed-fixtures-'));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

test('a run that names no spec file is not narrowed', () => {
  expect(namedSpecs(['test', '--project=desktop-dark'], SPECS)).toBeNull();
  expect(namedSpecs(['test', '--grep', 'groups'], SPECS)).toBeNull();
  expect(namedSpecs(['test', 'missing.spec.ts'], SPECS)).toBeNull();
});

test('a spec is found by path, line and part of a name, as Playwright finds it', () => {
  expect(namedSpecs(['test', 'e2e/rung1.spec.ts'], SPECS)).toEqual([SPECS[1]]);
  expect(namedSpecs(['test', 'rung1.spec.ts:24:3'], SPECS)).toEqual([SPECS[1]]);
  expect(namedSpecs(['test', 'rung1.spec.ts', 'Groups'], SPECS)).toEqual([SPECS[0], SPECS[1]]);
});

test('a filter that is not a valid expression keeps every fixture', () => {
  expect(namedSpecs(['test', 'rung1.spec.ts', '('], SPECS)).toBeNull();
});

test('a spec needs the main fixture and each fixture whose port it or its helpers read', () => {
  writeFileSync(join(directory, 'helper.ts'), 'export const at = VAULT_CONTROL_PORT;');
  writeFileSync(
    join(directory, 'one.spec.ts'),
    "import { at } from './helper';\nconst a = TRUST_PORTS[name];",
  );
  writeFileSync(join(directory, 'two.spec.ts'), 'const b = VOICE_PORT;');
  const keys = ['MAIN', 'TRUST', 'VAULT', 'VOICE'];
  expect(neededFixtures(['one.spec.ts'], keys, directory)).toEqual(
    new Set(['MAIN', 'TRUST', 'VAULT']),
  );
});

test('a port that no fixture has keeps every fixture', () => {
  writeFileSync(join(directory, 'one.spec.ts'), 'const a = NEW_THING_PORT;');
  expect(neededFixtures(['one.spec.ts'], ['MAIN'], directory)).toBeNull();
});

test('every journey names only ports that a fixture has', () => {
  const config = readFileSync(join(import.meta.dirname, '../../playwright.config.ts'), 'utf8');
  const keys = [...config.matchAll(/\b(?:fixture|perProject)\('([a-z0-9-]+)'/g)].map(([, name]) =>
    portKey(name!),
  );
  expect(keys).toContain('TAKEOVER_HOLD');
  for (const spec of readdirSync(journeys).filter((name) => name.endsWith('.spec.ts'))) {
    const needed = neededFixtures([spec], keys, journeys);
    expect(needed, spec).not.toBeNull();
    expect(needed!.size, spec).toBeLessThan(5);
  }
});
