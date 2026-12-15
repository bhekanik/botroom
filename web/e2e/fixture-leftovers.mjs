import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PREFIX = 'botroom-web-fixture-';
export const OWNER_FILE = 'owner.pid';
export const UNOWNED_AFTER_MS = 60 * 60_000;

export function claimFixtureFolder(directory, pid = process.pid) {
  writeFileSync(join(directory, OWNER_FILE), `${pid}\n`);
}

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function removeOrphanedFixtures(
  parent,
  { keep = null, now = Date.now(), alive = processAlive } = {},
) {
  let names;
  try {
    names = readdirSync(parent);
  } catch {
    return [];
  }
  const removed = [];
  for (const name of names) {
    if (!name.startsWith(PREFIX)) continue;
    const folder = join(parent, name);
    if (folder === keep) continue;
    try {
      const pid = ownerPid(folder);
      const orphaned = pid ? !alive(pid) : now - statSync(folder).mtimeMs >= UNOWNED_AFTER_MS;
      if (!orphaned) continue;
      rmSync(folder, { recursive: true, force: true });
      removed.push(name);
    } catch {}
  }
  return removed;
}

function ownerPid(folder) {
  let text;
  try {
    text = readFileSync(join(folder, OWNER_FILE), 'utf8');
  } catch {
    return null;
  }
  const pid = Number(text.trim());
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}
