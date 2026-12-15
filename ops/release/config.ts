import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { JourneysConfig } from './journeys.ts';

export interface ReleaseConfig {
  stateDir: string;
  ciRoot: string;
  ciUser: string;
  releases: string;
  current: string;
  toolDir: string;
  liveData: string;
  backups: string;
  ownerAuth: string;
  envFile: string;
  configDir: string;
  nodeBin: string;
  lock: string;
  repo: string;
  branch: string;
  origins: string[];
  idleWaitMs: number;
  healthMs: number;
  suiteTimeoutMs: number;
  keepReleases: number;
  rehearsalRoot: string;
  keepRehearsals: number;
  journeys: JourneysConfig;
  journeysWaitMs: number;
}

export const DEFAULTS: ReleaseConfig = {
  stateDir: '/var/lib/botroom-release',
  ciRoot: '/var/lib/botroom-ci',
  ciUser: 'botroom-ci',
  releases: '/opt/botroom/releases',
  current: '/opt/botroom/current',
  toolDir: '/opt/botroom/release-tool',
  liveData: '/var/lib/botroom/app',
  backups: '/var/lib/botroom/backups',
  ownerAuth: '/var/lib/botroom/auth/chatgpt.json',
  envFile: '/etc/botroom/botroom.env',
  configDir: '/etc/botroom/release',
  nodeBin: process.env.BOTROOM_NODE_BIN || dirname(process.execPath),
  lock: '/var/lock/botroom-release',
  repo: process.env.BOTROOM_REPO || '',
  branch: 'main',
  origins: [],
  idleWaitMs: 45 * 60_000,
  healthMs: 300_000,
  suiteTimeoutMs: 75 * 60_000,
  keepReleases: 5,
  rehearsalRoot: '/var/tmp',
  keepRehearsals: 2,
  journeys: undefined,
  journeysWaitMs: 3 * 60 * 60_000,
};

export function loadConfig(path: string = join(DEFAULTS.configDir, 'release.json')): ReleaseConfig {
  const file = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Partial<ReleaseConfig>)
    : {};
  const config = { ...DEFAULTS, ...file };
  if (!config.origins.length)
    throw new Error(
      `Set "origins" in ${path}: the public addresses the smoke and rehearsal check.`,
    );
  return config;
}
