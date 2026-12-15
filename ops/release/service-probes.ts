import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { exec } from './exec.ts';
import type { ReleaseConfig } from './config.ts';

export function serviceProbes({ config, node }: { config: ReleaseConfig; node: string }) {
  async function restartCount(): Promise<number> {
    return Number(
      (await exec('systemctl', ['show', 'botroom', '-p', 'NRestarts', '--value'])).out.trim(),
    );
  }

  function workersSeenSince(sinceMs: number): string[] {
    if (!Number.isFinite(sinceMs)) return [];
    const result = spawnSyncJson(node, [
      '-e',
      `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});const since=Number(process.argv[2]);console.log(JSON.stringify(d.prepare('SELECT name,seen,revoked FROM execution_workers').all().filter(w=>!w.revoked&&w.seen&&(typeof w.seen==='number'?(w.seen>1e12?w.seen:w.seen*1000):Date.parse(w.seen))>=since).map(w=>w.name).sort()))`,
      join(config.liveData, 'app.sqlite'),
      String(sinceMs),
    ]);
    return Array.isArray(result) ? (result as string[]) : [];
  }

  function freshWorkers(): string[] {
    const result = spawnSyncJson(node, [
      '-e',
      `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});const now=Date.now();console.log(JSON.stringify(d.prepare('SELECT name,seen,revoked FROM execution_workers').all().filter(w=>!w.revoked&&w.seen&&now-(typeof w.seen==='number'?(w.seen>1e12?w.seen:w.seen*1000):Date.parse(w.seen))<120000).map(w=>w.name).sort()))`,
      join(config.liveData, 'app.sqlite'),
    ]);
    return Array.isArray(result) ? (result as string[]) : [];
  }

  return { restartCount, workersSeenSince, freshWorkers };
}

function spawnSyncJson(cmd: string, args: string[]): unknown {
  try {
    return JSON.parse(execFileSync(cmd, args, { encoding: 'utf8' })) as unknown;
  } catch {
    return null;
  }
}

export const STARTUP_LINE =
  /^(Starting|Started) botroom\.service|^Botroom → |^Subscription models: |^Workers: pair through/;
