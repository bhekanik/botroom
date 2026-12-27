import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { runProcess, sanitizedEnv } from '../process.ts';
import {
  botEnvironment,
  botHome,
  claudeHome,
  personalEnvironment,
  writeBotBin,
} from '../bot-home.ts';
import { INSTALLED_CLIS } from './inventory.ts';
import type { WorkerAgent } from '../agent.ts';
import type { AgentJob, ShellJob } from './messages.ts';

export async function loginPath(agent: WorkerAgent) {
  const path = await agent.cachedProbe('login-path', async () => {
    const result = await runProcess(agent.shellBinary(), ['-lc', 'printf "\n%s\n" "$PATH"'], {
      cwd: agent.personHome(),
      env: { ...sanitizedEnv(), HOME: agent.personHome() },
      deadline: Date.now() + 5000,
      outputLimit: 65536,
    });
    const line =
      result.exitCode === 0 && !result.truncated ? result.stdout.trim().split('\n').pop() : '';
    return line && !line.includes('\0') && line.split(':').some(isAbsolute) ? line : false;
  });
  return path || process.env.PATH || '/usr/bin:/bin';
}

export async function botBin(agent: WorkerAgent) {
  const [ssh, ...found] = await Promise.all(
    ['ssh', ...INSTALLED_CLIS].map((name) => agent.installedBinary(name)),
  );
  return writeBotBin(agent.config.stateDir, {
    personHome: agent.personHome(),
    ssh,
    signedIn: Object.fromEntries(
      INSTALLED_CLIS.map((name, index) => [name, found[index]]).filter(([, binary]) => binary),
    ),
  });
}

function miseEnv(personHome: string): Record<string, string> {
  const dataDir = process.env.MISE_DATA_DIR || join(personHome, '.local', 'share', 'mise');
  const configDir = process.env.MISE_CONFIG_DIR || join(personHome, '.config', 'mise');
  if (
    !process.env.MISE_DATA_DIR &&
    !process.env.MISE_CONFIG_DIR &&
    !existsSync(dataDir) &&
    !existsSync(configDir)
  )
    return {};
  return {
    MISE_DATA_DIR: dataDir,
    MISE_CONFIG_DIR: configDir,
    MISE_CACHE_DIR: process.env.MISE_CACHE_DIR || join(personHome, '.cache', 'mise'),
    MISE_STATE_DIR: process.env.MISE_STATE_DIR || join(personHome, '.local', 'state', 'mise'),
    MISE_YES: '1',
  };
}

export async function shellEnvironment(agent: WorkerAgent, job: ShellJob) {
  const home = botHome(agent.config.stateDir, job.botId);
  if (job.personalProfile === true && agent.config.generalExecution)
    return personalEnvironment(agent.personHome(), await agent.loginPath(), home);
  return botEnvironment(
    home,
    `${await agent.botBin()}:${await agent.loginPath()}`,
    process.env,
    miseEnv(agent.personHome()),
  );
}

export async function nativeEnvironment(agent: WorkerAgent, job: AgentJob) {
  if (job.personalProfile === true && job.fullAccess === true && agent.config.generalExecution) {
    const home = botHome(agent.config.stateDir, job.botId);
    return personalEnvironment(agent.personHome(), await agent.loginPath(), home);
  }
  const path = `${await agent.botBin()}:${process.env.PATH || '/usr/bin:/bin'}`;
  const mise = miseEnv(agent.personHome());
  if (job.engine === 'claude')
    return botEnvironment(
      claudeHome(agent.config.stateDir, job.botId, agent.personHome()),
      path,
      process.env,
      mise,
    );
  return botEnvironment(botHome(agent.config.stateDir, job.botId), path, process.env, {
    ...mise,
    CODEX_HOME: join(agent.personHome(), '.codex'),
  });
}
