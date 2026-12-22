import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'oxc-parser';

const here = fileURLToPath(new URL('../', import.meta.url));
const SCRIPT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SWIFT = /\.swift$/;
const SKIPPED = /(^|\/)(node_modules|generated)\/|\.generated\.|^apple\/Packages\/Textual\//;
const LEGAL = /SPDX-License-Identifier|Copyright|Licensed under|\((Apache-2\.0|MIT)\)/;
const DIRECTIVE =
  /^[*\s]*(eslint-(disable|enable)|@ts-(expect-error|ignore|nocheck|check)\b|prettier-ignore|@vite-ignore|[#@]__(PURE|NO_SIDE_EFFECTS)__|c8 ignore|istanbul ignore|biome-ignore|oxlint-disable|webpackChunkName|@jsxImportSource|\/ <reference |swiftlint:|swift-tools-version:|__PRECACHE__)/;

type Span = { start: number; end: number; text: string };

const UNTRACKED =
  /(^|\/)(\.git|node_modules|dist|coverage|test-results|playwright-report|\.playwright-mcp|\.orchestrate|\.build|DerivedData)(\/|$)|^(data|auth|attachments|backups)\//;

export function listedFiles(root: string): string[] {
  if (existsSync(resolve(root, '.git')))
    return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
    }).split('\n');
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name).slice(resolve(root).length + 1))
    .filter((file) => !UNTRACKED.test(file));
}

export function codeFiles(root: string): string[] {
  return listedFiles(root)
    .filter(
      (file) =>
        (SCRIPT.test(file) || SWIFT.test(file)) &&
        !SKIPPED.test(file) &&
        existsSync(resolve(root, file)),
    )
    .sort();
}

export function swiftComments(source: string): Span[] {
  const spans: Span[] = [];
  let at = 0;
  const code = (closer: string | null): void => {
    let depth = 0;
    while (at < source.length) {
      const pair = source.slice(at, at + 2);
      if (pair === '//') {
        const end = source.indexOf('\n', at);
        const stop = end === -1 ? source.length : end;
        spans.push({ start: at, end: stop, text: source.slice(at + 2, stop) });
        at = stop;
      } else if (pair === '/*') {
        const start = at;
        let nested = 0;
        while (at < source.length) {
          if (source.startsWith('/*', at)) {
            nested++;
            at += 2;
          } else if (source.startsWith('*/', at)) {
            nested--;
            at += 2;
            if (nested === 0) break;
          } else at++;
        }
        spans.push({ start, end: at, text: source.slice(start + 2, at - 2) });
      } else if (source[at] === '"' || (source[at] === '#' && /^#+"/.test(source.slice(at)))) {
        string();
      } else if (closer && source[at] === '(') {
        depth++;
        at++;
      } else if (closer && source[at] === ')') {
        if (depth === 0) {
          at++;
          return;
        }
        depth--;
        at++;
      } else at++;
    }
  };
  const string = (): void => {
    const hashes = /^#*/.exec(source.slice(at))![0];
    at += hashes.length;
    const quote = source.startsWith('"""', at) ? '"""' : '"';
    at += quote.length;
    const close = `${quote}${hashes}`,
      escape = `\\${hashes}`;
    while (at < source.length) {
      if (source.startsWith(close, at)) {
        at += close.length;
        return;
      }
      if (source.startsWith(`${escape}(`, at)) {
        at += escape.length + 1;
        code(')');
      } else if (source.startsWith(escape, at)) at += escape.length + 1;
      else at++;
    }
  };
  code(null);
  return spans;
}

function comments(file: string, source: string): Span[] {
  if (SWIFT.test(file)) return swiftComments(source);
  const { comments: found, program } = parseSync(file, source);
  return found
    .filter(({ start }) => start !== program.hashbang?.start)
    .map(({ start, end, value }) => ({ start, end, text: value }));
}

export function commentLines(file: string, source: string): number {
  const lines = new Set<number>();
  let line = 0,
    at = 0;
  for (const span of comments(file, source).sort((a, b) => a.start - b.start)) {
    for (; at < span.start; at++) if (source[at] === '\n') line++;
    if (DIRECTIVE.test(span.text) || LEGAL.test(span.text)) continue;
    lines.add(line);
    for (; at < span.end; at++) if (source[at] === '\n') lines.add(++line);
  }
  return lines.size;
}

export function measureComments(
  root: string,
  files: readonly string[] = codeFiles(root),
): Map<string, number> {
  const found = new Map<string, number>();
  for (const file of files) {
    const count = commentLines(file, readFileSync(resolve(root, file), 'utf8'));
    if (count > 0) found.set(file, count);
  }
  return found;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = measureComments(here);
  if (found.size) {
    const files = [...found].map(([file, count]) => `${file}: ${count} comment lines`);
    throw new Error(
      `Code carries no comments (D-864). Move decisions to the decision log and file workarounds in docs/issues/. The listed files contain comments.\n${files.join('\n')}`,
    );
  }
  console.log('No comments in code.');
}
