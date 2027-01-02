import { accessSync, constants, existsSync } from 'node:fs';
import { cpus, freemem, homedir, loadavg, platform, totalmem } from 'node:os';
import { runProcess, sanitizedEnv } from '../process.ts';
import { probeNative } from '../native.ts';
import {
  COMPUTER_FILES_CAPABILITY,
  PERSONAL_PROFILE_CAPABILITY,
  COMPUTER_HOME_CLEAR_CAPABILITY,
  COMPUTER_HOME_MOVE_CAPABILITY,
} from '../protocol/computer-files.ts';
import { BROWSE_LABELS_CAPABILITY } from '../protocol/computer-browse.ts';
import {
  COMPUTER_CONTAIN_CAPABILITY,
  COMPUTER_HOST_CAPABILITY,
  COMPUTER_PERSON_DESKTOP_CAPABILITY,
  COMPUTER_PERSON_SHELL_CAPABILITY,
  COMPUTER_VIEW_CAPABILITY,
  COMPUTER_VIEW_WATCH_CAPABILITY,
} from '../computer-host.ts';
import { imageCarriesContainment } from '../computer-contain.ts';
import { imageCarriesViewer } from '../person-viewer.ts';
import { GUARD_REASONS, describeContainment } from '../computer-guard.ts';
import { CONNECTOR_CLIS } from '../protocol/connector-registry.ts';
import {
  BROWSER_TABS_CAPABILITY,
  BROWSER_TABS_METADATA_CAPABILITY,
} from '../protocol/browser-tabs.ts';
import { canReadTabs } from '../browser-tabs.ts';
import { T3_CODE_CAPABILITY } from '../protocol/t3-code.ts';
import { CODING_CLIS } from '../protocol/coding-harnesses.ts';
import { probeT3Code } from '../t3-code.ts';
import type { T3CodeProbe } from '../t3-code.ts';
import { commandPath } from './command-path.ts';
import { executable, resolveWorkspace } from './paths.ts';
import type { WorkerAgent } from '../agent.ts';
import type { NativeProbe } from '../native.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { ReportedContainment, WorkerInventory } from './messages.ts';
import type { CachedProbe, GuardReport, KeptGuardAnswer } from './state.ts';
import { discoverLocalSkills } from './skill-inventory.ts';

const COMMON_CLIS = ['gh', 'gcloud'] as const;
const OPTIONAL_ADAPTER_CLIS = ['gog', 'gws', 'ms-todo', 'mxr', 't3'] as const;
const CLI_NAME = /^[a-zA-Z0-9_.-]{1,40}$/;

function configuredInstalledClis(
  raw: string | undefined = process.env.BOTROOM_INSTALLED_CLIS,
): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((name) => name.trim())
    .filter((name) => CLI_NAME.test(name));
}

export const INSTALLED_CLIS = Object.freeze([
  ...new Set([...COMMON_CLIS, ...OPTIONAL_ADAPTER_CLIS]),
]);
const GUARD_RECHECK_MS = 10 * 60_000;
const GUARD_RETRY_MS = 60_000;

export async function cachedProbe<Value>(
  agent: WorkerAgent,
  key: string,
  probe: () => Value | Promise<Value>,
): Promise<Value | false> {
  const cached = agent.probes.get(key);
  const known = (entry: CachedProbe) =>
    (entry.last ? entry.last.value : entry.promise) as Value | false | Promise<Value | false>;
  if (cached && cached.expires > Date.now()) return known(cached);
  const entry: CachedProbe = {
    expires: Date.now() + 30000,
    promise: Promise.resolve()
      .then(probe)
      .catch((): false => false),
    ...(cached?.last ? { last: cached.last } : {}),
  };
  void entry.promise.then((value) => {
    entry.last = { value };
  });
  agent.probes.set(key, entry);
  return known(entry);
}

export async function containment(agent: WorkerAgent): Promise<KeptGuardAnswer> {
  const age = agent.guardAnswer ? Date.now() - agent.guardAnswer.checkedAt : Infinity;
  if (
    !agent.guardPending &&
    age >= (agent.guardAnswer?.contained ? GUARD_RECHECK_MS : GUARD_RETRY_MS)
  ) {
    agent.guardPending = Promise.resolve()
      .then(() => agent.guard(agent.computers as ComputerHost))
      .catch((): GuardReport => ({ contained: false, reason: 'guard_probe_failed' }))
      .then((raw) => {
        const answer = {
          ...raw,
          contained: raw?.contained === true,
          checkedAt: Number.isFinite(raw?.checkedAt) ? raw!.checkedAt : Date.now(),
        } as KeptGuardAnswer;
        const before = agent.guardAnswer;
        agent.guardAnswer = answer;
        agent.guardPending = null;
        if (!before || before.contained !== answer.contained || before.reason !== answer.reason) {
          try {
            const line = describeContainment(agent.config.name, answer);
            if (answer.contained) agent.log.log(line);
            else agent.log.error(line);
          } catch {}
        }
        return answer;
      });
  }
  return (agent.guardAnswer ?? agent.guardPending) as KeptGuardAnswer | Promise<KeptGuardAnswer>;
}

export async function inventory(agent: WorkerAgent): Promise<WorkerInventory> {
  const capabilities = [
    'profile:trusted-host',
    `os:${platform()}`,
    ...agent.config.fileAccess.map((action) => `file:${action}`),
  ];
  if (agent.config.engines.codex) capabilities.push('native-lease:codex-v1');
  if (agent.config.approvals) capabilities.push('approval:native');
  if (agent.config.generalExecution) capabilities.push('exec:general', PERSONAL_PROFILE_CAPABILITY);
  let containment: ReportedContainment | undefined;
  if (
    agent.computers &&
    (await agent.cachedProbe(COMPUTER_HOST_CAPABILITY, () => agent.computers!.probe()))
  ) {
    const guard = await agent.containment();
    containment = {
      contained: guard.contained === true,
      proxy: agent.computers.config?.egress?.enabled === true,
      checkedAt: guard.checkedAt,
      ...(guard.contained
        ? { form: guard.form === 'no_network' ? 'no_network' : 'guard' }
        : { reason: GUARD_REASONS.includes(guard.reason) ? guard.reason : 'guard_probe_failed' }),
    };
    if (containment.contained)
      capabilities.push(
        COMPUTER_HOST_CAPABILITY,
        'computer:persistent',
        COMPUTER_FILES_CAPABILITY,
        COMPUTER_HOME_CLEAR_CAPABILITY,
        COMPUTER_HOME_MOVE_CAPABILITY,
        COMPUTER_PERSON_SHELL_CAPABILITY,
        COMPUTER_PERSON_DESKTOP_CAPABILITY,
        BROWSE_LABELS_CAPABILITY,
      );
    const computers = agent.computers;
    if (
      containment.contained &&
      (await agent.cachedProbe(COMPUTER_VIEW_CAPABILITY, () =>
        imageCarriesViewer(computers, computers.config.image),
      ))
    )
      capabilities.push(COMPUTER_VIEW_CAPABILITY, COMPUTER_VIEW_WATCH_CAPABILITY);
    if (
      containment.contained &&
      (await agent.cachedProbe(COMPUTER_CONTAIN_CAPABILITY, () =>
        imageCarriesContainment(computers, computers.config.image),
      ))
    )
      capabilities.push(COMPUTER_CONTAIN_CAPABILITY);
  }
  if (capabilities.includes(COMPUTER_HOST_CAPABILITY) && agent.computers!.config?.egress?.enabled) {
    capabilities.push('egress:proxy');
    capabilities.push('egress:browser-door');
    capabilities.push('egress:public-browser', 'egress:public-web');
  }
  const measured = agent.config.generalExecution ? await agent.boundary() : undefined;
  const connectors = await agent.connectorInventory();
  for (const cli of Object.keys(connectors))
    if (!capabilities.includes(`tool:${cli}`)) capabilities.push(`tool:${cli}`);
  if (canReadTabs()) capabilities.push(BROWSER_TABS_CAPABILITY, BROWSER_TABS_METADATA_CAPABILITY);
  const t3Binary = await agent.installedBinary('t3');
  const t3Code = t3Binary
    ? ((await agent.cachedProbe('t3-code', async () =>
        probeT3Code(t3Binary, agent.personHome(), await agent.loginPath()),
      )) as T3CodeProbe | false)
    : false;
  if (t3Code && t3Code.ready) capabilities.push(T3_CODE_CAPABILITY);
  const installed = await agent.installedInventory();
  const codingClis = await codingCliInventory(agent);
  const localSkills = await agent.cachedProbe('local-skills', () =>
    discoverLocalSkills(agent.config.skillRoots),
  );
  const workspaces: WorkerInventory['workspaces'] = [];
  for (const id of Object.keys(agent.config.workspaces)) {
    try {
      resolveWorkspace(agent.config, id);
      workspaces.push({ id, name: id });
      capabilities.push(`workspace:${id}`);
    } catch {}
  }
  const cwd = existsSync(agent.config.stateDir) ? agent.config.stateDir : agent.personHome();
  await Promise.all(
    Object.entries(agent.config.commands).map(async ([name, command]) => {
      try {
        accessSync(command.binary, constants.X_OK);
      } catch {
        return;
      }
      capabilities.push(`tool:${name}`);
      if (
        command.authProbe &&
        (await agent.cachedProbe(`tool:${name}`, async () => {
          const result = await runProcess(command.authProbe!.binary, command.authProbe!.args, {
            cwd,
            env: sanitizedEnv(),
            deadline: Date.now() + 5000,
            outputLimit: 16384,
          });
          return (
            result.exitCode === 0 &&
            !result.reason &&
            !result.truncated &&
            (!command.authProbe!.includes || result.stdout.includes(command.authProbe!.includes))
          );
        }))
      )
        capabilities.push(`auth:${name}`);
    }),
  );
  const engines: WorkerInventory['engines'] = {};
  await Promise.all(
    Object.entries(agent.config.engines).map(async ([name, definition]) => {
      try {
        accessSync(definition.binary, constants.X_OK);
      } catch {
        return;
      }
      capabilities.push(`engine:${name}`);
      const auth = (await agent.cachedProbe(`engine:${name}`, () =>
        probeNative(name, definition, { cwd }),
      )) as Partial<NativeProbe> | undefined;
      if (auth?.authenticated) capabilities.push(`auth:${name}`);
      engines[name] = {
        authenticated: Boolean(auth?.authenticated),
        ...(auth?.models ? { models: auth.models } : {}),
        ...(auth?.version ? { version: auth.version } : {}),
      };
    }),
  );
  return {
    capabilities: capabilities.sort(),
    workspaces,
    installed,
    localSkills: localSkills || undefined,
    ...(containment ? { containment } : {}),
    ...(measured ? { boundary: measured } : {}),
    resources: {
      freeMemory: freemem(),
      totalMemory: totalmem(),
      cpuLoad: (loadavg()[0] as number) / Math.max(1, cpus().length),
    },
    slots: 1,
    occupiedSlots: agent.active ? 1 : 0,
    platform: platform(),
    profile: 'trusted-host',
    engines,
    connectors,
    ...(t3Code ? { t3Code } : {}),
    ...(codingClis.length ? { codingHarnesses: { clis: codingClis } } : {}),
    journal: agent.journalStatus(),
  };
}

export async function connectorInventory(agent: WorkerAgent) {
  const found: WorkerInventory['connectors'] = {};
  await Promise.all(
    Object.entries(CONNECTOR_CLIS).map(async ([cli, spec]) => {
      const binary = await agent.connectorBinary(cli);
      if (!binary) return;
      const accounts = await agent.cachedProbe(`connector:${cli}`, async () => {
        const result = await runProcess(binary, spec.accountsArgv, {
          cwd: homedir(),
          env: { ...sanitizedEnv(), HOME: homedir() },
          deadline: Date.now() + 5000,
          outputLimit: 65536,
        });
        return result.exitCode === 0 && !result.truncated ? spec.parseAccounts(result.stdout) : [];
      });
      found[cli] = { accounts: Array.isArray(accounts) ? accounts : [] };
    }),
  );
  return found;
}

export async function installedInventory(agent: WorkerAgent) {
  const candidates = [
    ...new Set([
      ...INSTALLED_CLIS,
      ...configuredInstalledClis(),
      ...Object.keys(agent.config.commands).filter((name) => CLI_NAME.test(name)),
    ]),
  ];
  const found: string[] = [];
  await Promise.all(
    candidates.map(async (name) => {
      if (await agent.installedBinary(name)) found.push(name);
    }),
  );
  return found.sort();
}

export async function codingCliInventory(agent: WorkerAgent) {
  const extra = (process.env.BOTROOM_CODING_CLIS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => CLI_NAME.test(name));
  const candidates = [...new Set([...CODING_CLIS, ...extra])];
  const found: string[] = [];
  await Promise.all(
    candidates.map(async (name) => {
      if (await agent.installedBinary(name)) found.push(name);
    }),
  );
  return found.sort();
}

export function installedBinary(agent: WorkerAgent, name: string) {
  return agent.cachedProbe(`installed:${name}`, async () => {
    const path = await commandPath(agent.shellBinary(), name);
    try {
      return path && executable(path) ? path : false;
    } catch {
      return false;
    }
  });
}

export function connectorBinary(agent: WorkerAgent, cli: string) {
  return agent.cachedProbe(`connector-binary:${cli}`, async () => {
    const path = await commandPath(agent.shellBinary(), cli);
    try {
      return path ? executable(path) : false;
    } catch {
      return false;
    }
  });
}
