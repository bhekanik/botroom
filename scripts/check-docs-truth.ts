import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { listedFiles } from './check-comments.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const HISTORICAL_LINE = /\b(?:retired|gone|legacy|replaced|formerly|404)\b/i;
const REPO_PATH =
  /`((?:server|web|contracts|workers|scripts|test|ops|evals|apple)\/[A-Za-z0-9_./-]+\.(?:ts|tsx|mjs|js|swift|json|md))`/g;
const FENCE = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/;
const INLINE_CODE = /(`+)(?!`).*?(?<!`)\1(?!`)/g;
const MARKDOWN_LINK = /\]\(\s*(?:<([^>]*)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))[^)]*\)/g;
const LINK_DEFINITION = /^\s{0,3}\[[^\]]+\]:\s*(?:<([^>]*)>|(\S+))/g;
const NOT_A_FILE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|$)/i;
const STALE_SYMBOLS: readonly { token: string; reason: string }[] = [
  { token: 'OWNER_EFFECTS', reason: 'OWNER_EFFECTS no longer exists in server/policy/' },
  {
    token: '`managed-connectors/',
    reason: 'managed connectors live under server/connectors/managed/',
  },
  {
    token: 'limited to 32 KiB',
    reason: 'workspace file transfer limit is 256 KiB under D-1207',
  },
  {
    token: 'at most 32 KiB in a granted workspace',
    reason: 'workspace_file limit is 256 KiB under D-1207',
  },
  {
    token: 'ask the person one question about it before narrowing',
    reason: 'superseded by D-1207 (make sensible reversible defaults and finish research)',
  },
  {
    token: 'A change through a connected app asks every time and takes no grant',
    reason: 'superseded by D-1207 (own-account writes and own-address emails run directly)',
  },
  {
    token: 'A send capability must expire',
    reason: 'superseded by D-1207 (standing grants allow Until you revoke it)',
  },
  {
    token: 'never on a key problem',
    reason: 'HomeBackedSearch falls back on no_key too under D-1207',
  },
];

const CatalogSchema = z.object({
  rows: z.array(z.object({ path: z.string(), status: z.enum(['v1', 'retired', 'platform']) })),
});

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function operatingDocPaths(repoRoot: string): string[] {
  const results: string[] = [];
  for (const single of ['AGENTS.md', 'README.md', 'web/e2e/README.md']) {
    if (existsSync(resolve(repoRoot, single))) results.push(single);
  }
  const folders = [
    'docs',
    'docs/api',
    'docs/managed-connectors',
    'docs/runtime-services',
    'ops/release',
    'ops/journeys',
    'ops/dev-sweep',
  ];
  for (const folder of folders) {
    const abs = resolve(repoRoot, folder);
    if (!existsSync(abs)) continue;
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md')) results.push(`${folder}/${entry.name}`);
    }
  }
  return results.sort();
}

function decodedPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function brokenLinkProblems(repoRoot = root): string[] {
  const files = listedFiles(repoRoot).filter((file) => file && existsSync(resolve(repoRoot, file)));
  const known = new Set(['.']);
  for (const file of files) {
    for (let path = file; !known.has(path); path = posix.dirname(path)) known.add(path);
  }
  const problems: string[] = [];
  for (const rel of files.filter((file) => file.endsWith('.md')).sort()) {
    let fence = '';
    for (const [index, line] of readFileSync(resolve(repoRoot, rel), 'utf8')
      .split('\n')
      .entries()) {
      const marker = FENCE.exec(line);
      if (fence) {
        if (marker && marker[1]!.startsWith(fence) && !marker[2]!.trim()) fence = '';
        continue;
      }
      if (marker) {
        fence = marker[1]!;
        continue;
      }
      const prose = line.replace(INLINE_CODE, '');
      for (const match of [...prose.matchAll(MARKDOWN_LINK), ...prose.matchAll(LINK_DEFINITION)]) {
        const link = match[1] ?? match[2]!;
        if (NOT_A_FILE.test(link)) continue;
        const target = decodedPath(link.split(/[?#]/)[0]!);
        const path = target.startsWith('/')
          ? target.slice(1)
          : posix.join(posix.dirname(rel), target);
        if (!known.has(posix.normalize(path || '.').replace(/\/$/, '')))
          problems.push(`${rel}:${index + 1}: link to missing file ${link}`);
      }
    }
  }
  return problems;
}

export function docsTruthProblems(repoRoot = root, docs = operatingDocPaths(repoRoot)): string[] {
  const catalogPath = resolve(repoRoot, 'docs/runtime-services/operation-catalog.json');
  const retiredMatchers = existsSync(catalogPath)
    ? [
        ...new Set(
          CatalogSchema.parse(JSON.parse(readFileSync(catalogPath, 'utf8')))
            .rows.filter((row) => row.status === 'retired')
            .map((row) => row.path.split('?')[0]!),
        ),
      ]
        .sort()
        .map((route) => ({
          route,
          pattern: new RegExp(`(?<![A-Za-z0-9_/-])${escapeRegExp(route)}(?![A-Za-z0-9_/-])`),
        }))
    : [];

  const problems: string[] = [];
  for (const rel of docs) {
    const abs = resolve(repoRoot, rel);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, 'utf8').split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      const lineNo = index + 1;
      for (const stale of STALE_SYMBOLS) {
        if (line.includes(stale.token))
          problems.push(`${rel}:${lineNo}: ${stale.token} (${stale.reason})`);
      }
      if (!HISTORICAL_LINE.test(line)) {
        for (const { route, pattern } of retiredMatchers) {
          if (pattern.test(line))
            problems.push(`${rel}:${lineNo}: retired route ${route} cited as active`);
        }
      }
      for (const match of line.matchAll(REPO_PATH)) {
        const target = match[1]!;
        if (target.includes('*') || target.includes('{') || target.includes('<')) continue;
        if (!existsSync(resolve(repoRoot, target)))
          problems.push(`${rel}:${lineNo}: missing repository path ${target}`);
      }
    }
  }
  const companion = resolve(repoRoot, 'docs/blueprint/companion.html');
  if (existsSync(companion))
    problems.push('docs/blueprint/companion.html: HTML blueprint mirror was removed under D-1206');
  const blueprintDir = resolve(repoRoot, 'docs/blueprint');
  if (existsSync(blueprintDir)) {
    for (const entry of readdirSync(blueprintDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name === '31-decision-log.md')
        continue;
      const rel = `docs/blueprint/${entry.name}`;
      const lines = readFileSync(resolve(blueprintDir, entry.name), 'utf8').split('\n');
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]!;
        if (/^\s*>[^\n]*Current code\b/i.test(line))
          problems.push(`${rel}:${index + 1}: Current code restatement block removed under D-1206`);
        for (const stale of STALE_SYMBOLS) {
          if (line.includes(stale.token))
            problems.push(`${rel}:${index + 1}: ${stale.token} (${stale.reason})`);
        }
      }
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = [...docsTruthProblems(root), ...brokenLinkProblems(root)];
  if (problems.length) {
    console.error(`Doc truth check failed (${problems.length}):\n${problems.join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Operating docs match live routes and repository paths (${operatingDocPaths(root).length} files). Every relative Markdown link resolves.`,
    );
  }
}
