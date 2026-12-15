import { existsSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ReleaseConfig } from './config.ts';

export function releasePruner({
  config,
  liveDir,
  canonical,
}: {
  config: ReleaseConfig;
  liveDir: () => string;
  canonical: (path: string) => string;
}) {
  function prune({
    previous = livePrevious(),
    also = null,
  }: { previous?: string | null; also?: string | null } = {}): string[] {
    const keep = new Set(
      ([liveDir(), previous].filter(Boolean) as string[]).map((path) => canonical(dirname(path))),
    );
    if (also) keep.add(canonical(join(config.releases, also)));
    for (const name of readdirSync(config.releases)) {
      const link = join(config.releases, name, 'app', 'node_modules');
      try {
        keep.add(canonical(dirname(dirname(readlinkSync(link)))));
      } catch {}
    }
    const ours = readdirSync(config.releases)
      .map((name) => join(config.releases, name))
      .filter((dir) => existsSync(join(dir, 'made-by')))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    const removed: string[] = [];
    for (const dir of ours.slice(config.keepReleases))
      if (!keep.has(canonical(dir))) {
        rmSync(dir, { recursive: true, force: true });
        removed.push(dir);
      }
    return removed;
  }

  function livePrevious(): string | null {
    try {
      return (
        (
          JSON.parse(readFileSync(join(dirname(liveDir()), 'release-evidence.json'), 'utf8')) as {
            previous?: string;
          }
        ).previous ?? null
      );
    } catch {
      return null;
    }
  }

  return { prune };
}
