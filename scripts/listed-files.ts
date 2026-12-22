import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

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
