import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  localSkillId,
  SKILL_INVENTORY_LIMITS as LIMITS,
  skillSummary,
  skillSummaryDigest,
} from '../protocol/skill-inventory.ts';
import type { LocalSkill, LocalSkills } from '../protocol/skill-inventory.ts';
import { sensitive } from '../protocol/sensitive.ts';

export function conventionalSkillRoots(home = homedir()): string[] {
  return ['.agents/skills', '.claude/skills', '.codex/skills'].map((path) => join(home, path));
}

async function metadata(root: string, path: string): Promise<LocalSkill | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat();
    if (!before.isFile()) return null;
    const buffer = Buffer.alloc(LIMITS.headerBytes);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const text = buffer.subarray(0, bytesRead).toString('utf8').replace(/\r\n/g, '\n');
    const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
    if (!match || match[1]!.includes('\ufffd')) return null;
    const summary = skillSummary(match[1]!);
    const after = await file.stat(),
      current = await lstat(path);
    if (
      !summary ||
      sensitive(root + '\n' + path) ||
      before.ino !== current.ino ||
      before.dev !== current.dev ||
      before.mtimeMs !== after.mtimeMs ||
      before.size !== after.size ||
      current.isSymbolicLink()
    )
      return null;
    const sha256 = skillSummaryDigest(summary.name, summary.description);
    return {
      ...summary,
      root,
      path,
      sha256,
      id: localSkillId(root, path, sha256),
      source: 'worker-local',
      ownership: 'local-installation',
    };
  } finally {
    await file.close();
  }
}

export async function discoverLocalSkills(
  roots: readonly string[],
  now = Date.now(),
): Promise<LocalSkills> {
  const skills: LocalSkill[] = [],
    seen = new Set<string>();
  let partial = false;
  for (const configured of roots.slice(0, LIMITS.roots)) {
    try {
      const root = await realpath(configured);
      if (root === '/') {
        partial = true;
        continue;
      }
      if (seen.has(root)) continue;
      seen.add(root);
      const directory = await opendir(root);
      let entries = 0;
      for await (const entry of directory) {
        if (++entries > LIMITS.entries || skills.length >= LIMITS.skills) {
          partial = true;
          break;
        }
        if (entry.isSymbolicLink()) {
          partial = true;
          continue;
        }
        if (!entry.isDirectory()) continue;
        const folder = join(root, entry.name);
        if ((await realpath(folder)) !== folder || (await lstat(folder)).isSymbolicLink()) {
          partial = true;
          continue;
        }
        try {
          const path = join(folder, 'SKILL.md');
          const found = await metadata(root, path);
          if (found && (await realpath(folder)) === folder) {
            if (Buffer.byteLength(JSON.stringify([...skills, found])) > LIMITS.wireBytes) {
              partial = true;
              break;
            }
            skills.push(found);
          } else partial = true;
        } catch {
          partial = true;
        }
      }
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT')
        partial = true;
    }
  }
  return {
    version: 1,
    status: roots.length ? 'reported' : 'unconfigured',
    checkedAt: now,
    partial,
    skills: skills.sort((a, b) => a.path.localeCompare(b.path)),
  };
}
