import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  discoverLocalSkills,
  conventionalSkillRoots,
} from '../../workers/agent/skill-inventory.ts';
import {
  SKILL_INVENTORY_LIMITS,
  sanitizeLocalSkills,
} from '../../workers/protocol/skill-inventory.ts';

test('local metadata scan rejects malformed, sensitive and symlinked skill files without leaking bodies', async (t) => {
  const temporary = await mkdtemp(join(tmpdir(), 'botroom-skill-inventory-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const root = await realpath(temporary),
    skills = join(root, 'skills');
  await mkdir(skills);
  const put = async (name: string, text: string) => {
    const dir = join(skills, name);
    await mkdir(dir);
    await writeFile(join(dir, 'SKILL.md'), text);
  };
  await put(
    'valid',
    '---\nname: "document-work"\ndescription: >-\n  Use when producing documents\n  from local source files.\nallowed-tools: everything\n---\nDO NOT EXPOSE BODY\n',
  );
  await put('duplicate', '---\nname: first\nname: second\ndescription: Duplicate metadata.\n---\n');
  await put('secret', '---\nname: secret\ndescription: api_key=not-a-real-fixture-secret\n---\n');
  await put(
    'oversize',
    `---\nname: large\ndescription: ${'x'.repeat(SKILL_INVENTORY_LIMITS.headerBytes)}\n---\n`,
  );
  await put('alias', '---\nname: alias\ndescription: *unresolved\n---\n');
  await put('no-files', 'Not a metadata document.');
  const external = join(root, 'external');
  await mkdir(external);
  await writeFile(
    join(external, 'SKILL.md'),
    '---\nname: outside\ndescription: Never advertise outside a root.\n---\n',
  );
  await symlink(external, join(skills, 'linked-directory'));
  await mkdir(join(skills, 'linked-file'));
  await symlink(join(external, 'SKILL.md'), join(skills, 'linked-file', 'SKILL.md'));
  const report = await discoverLocalSkills([skills, skills], 1234);
  assert.equal(report.partial, true);
  assert.equal(report.skills.length, 1);
  assert.equal(
    report.skills[0]?.description,
    'Use when producing documents from local source files.',
  );
  assert.equal(report.skills[0]?.root, skills);
  assert.equal(report.skills[0]?.source, 'worker-local');
  assert.equal(report.skills[0]?.ownership, 'local-installation');
  assert.doesNotMatch(
    JSON.stringify(report),
    /DO NOT EXPOSE BODY|allowed-tools|not-a-real-fixture-secret|outside/,
  );
  assert.deepEqual(sanitizeLocalSkills(report), report);
  assert.equal(
    sanitizeLocalSkills({
      ...report,
      skills: [{ ...report.skills[0], path: join(external, 'SKILL.md') }],
    }),
    undefined,
  );
  assert.equal(
    sanitizeLocalSkills({
      ...report,
      skills: [{ ...report.skills[0], name: 'renamed' }],
    }),
    undefined,
  );
  assert.equal(sanitizeLocalSkills({ ...report, version: 2 }), undefined);
  assert.equal(sanitizeLocalSkills({ ...report, status: ['reported'] }), undefined);
});

test('local metadata inventory stops before the heartbeat metadata budget and marks a partial report', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'botroom-skill-cap-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (let i = 0; i < SKILL_INVENTORY_LIMITS.skills; i++) {
    const folder = join(root, `skill-${i}`);
    await mkdir(folder);
    await writeFile(
      join(folder, 'SKILL.md'),
      `---\nname: skill-${i}\ndescription: ${'A'.repeat(1000)}\n---\n`,
    );
  }
  const report = await discoverLocalSkills([root]);
  assert.equal(report.partial, true);
  assert.ok(report.skills.length > 0 && report.skills.length < SKILL_INVENTORY_LIMITS.skills);
  assert.ok(Buffer.byteLength(JSON.stringify(report.skills)) <= SKILL_INVENTORY_LIMITS.wireBytes);
  assert.deepEqual(sanitizeLocalSkills(report), report);
});

test('unconfigured discovery reads no roots and conventional locations resolve only against the supplied fixture home', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'botroom-conventional-skills-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  assert.deepEqual(await discoverLocalSkills([], 1234), {
    version: 1,
    status: 'unconfigured',
    checkedAt: 1234,
    partial: false,
    skills: [],
  });
  const roots = conventionalSkillRoots(home);
  assert.ok(roots.every((root) => root.startsWith(home + '/')));
  assert.deepEqual((await discoverLocalSkills(roots, 1234)).skills, []);
  await mkdir(join(roots[0]!, 'fixture'), { recursive: true });
  await writeFile(
    join(roots[0]!, 'fixture', 'SKILL.md'),
    '---\nname: fixture\ndescription: Use when checking conventional roots.\n---\n',
  );
  assert.equal((await discoverLocalSkills(roots)).skills[0]?.name, 'fixture');
});
