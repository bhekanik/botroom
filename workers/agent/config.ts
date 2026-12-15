import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { platform } from 'node:os';
import { boundedArgs } from '../process.ts';
import { validateComputerHost } from '../computer-host.ts';
import { NAME } from './names.ts';
import { absolute, executable } from './paths.ts';
import type { NativeDefinition } from '../native.ts';
import type { ComputerHostConfig, ComputerHostSettings } from '../computer-host.ts';
import { conventionalSkillRoots } from './skill-inventory.ts';
import { SKILL_INVENTORY_LIMITS } from '../protocol/skill-inventory.ts';

function object(value: unknown, label: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 64)
    throw new Error(`Invalid ${label}`);
  return value as Record<string, unknown>;
}

export type FileAction = 'read' | 'write' | 'list';
type CommandDefinition = {
  binary: string;
  args: string[];
  authProbe?: { binary: string; args: string[]; includes: string | undefined };
};
type DefinitionInput = { binary?: unknown; args?: unknown; authProbe?: unknown };
export type WorkerConfigInput = {
  coordinatorUrl?: unknown;
  coordinator?: unknown;
  name?: unknown;
  stateDir?: unknown;
  workspaces?: unknown;
  commands?: unknown;
  engines?: unknown;
  fileAccess?: unknown;
  computerHost?: ComputerHostSettings | null;
  generalExecution?: unknown;
  approvals?: unknown;
  skillRoots?: unknown;
};
export type WorkerConfig = {
  coordinatorUrl: string;
  name: string;
  stateDir: string;
  workspaces: Record<string, string>;
  commands: Record<string, CommandDefinition>;
  engines: Record<string, NativeDefinition>;
  approvals: boolean;
  fileAccess: FileAction[];
  profile: 'trusted-host';
  computerHost: ComputerHostConfig | null;
  generalExecution: boolean;
  skillRoots: string[];
};

export function validateConfig(value: WorkerConfigInput): WorkerConfig {
  object(value, 'worker configuration');
  const coordinator = new URL((value.coordinatorUrl ?? value.coordinator) as string);
  if (
    !['http:', 'https:'].includes(coordinator.protocol) ||
    coordinator.username ||
    coordinator.password ||
    coordinator.search ||
    coordinator.hash ||
    coordinator.pathname !== '/' ||
    (coordinator.protocol === 'http:' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(coordinator.hostname))
  ) {
    throw new Error('Coordinator must be an HTTPS origin (HTTP allowed only on loopback)');
  }
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80)
    throw new Error('Worker name is required (80 characters maximum)');
  const stateDir = resolve(absolute(value.stateDir, 'stateDir'));
  const workspaces: WorkerConfig['workspaces'] = Object.create(null);
  for (const [id, path] of Object.entries(object(value.workspaces, 'workspaces'))) {
    if (!NAME.test(id)) throw new Error('Invalid workspace ID');
    absolute(path, 'Workspace');
    const root = realpathSync(path as string);
    if (!statSync(root).isDirectory()) throw new Error('Workspace must be a directory');
    workspaces[id] = root;
  }
  if (!Object.keys(workspaces).length) throw new Error('At least one workspace is required');
  const commands: WorkerConfig['commands'] = Object.create(null);
  for (const [name, definition] of Object.entries(
    object(value.commands ?? {}, 'commands') as Record<string, DefinitionInput>,
  )) {
    if (!NAME.test(name)) throw new Error('Invalid command name');
    object(definition, 'command definition');
    commands[name] = { binary: executable(definition.binary), args: boundedArgs(definition.args) };
    if (definition.authProbe) {
      const probe = object(definition.authProbe, 'auth probe');
      if (
        probe.includes !== undefined &&
        (typeof probe.includes !== 'string' || probe.includes.length > 1024 || !probe.includes)
      )
        throw new Error('Invalid auth probe match');
      commands[name].authProbe = {
        binary: executable(probe.binary),
        args: boundedArgs(probe.args),
        includes: probe.includes,
      };
    }
  }
  const engines: WorkerConfig['engines'] = Object.create(null);
  for (const [name, definition] of Object.entries(
    object(value.engines ?? {}, 'engines') as Record<string, DefinitionInput>,
  )) {
    if (!['codex', 'claude'].includes(name)) throw new Error('Unsupported native engine');
    if (Object.hasOwn(commands, name))
      throw new Error('Command and engine names must not share auth capability IDs');
    object(definition, 'engine definition');
    engines[name] = { binary: executable(definition.binary) };
  }
  const fileAccess = value.fileAccess ?? [];
  if (
    !Array.isArray(fileAccess) ||
    fileAccess.length > 3 ||
    fileAccess.some((action) => !['read', 'write', 'list'].includes(action))
  ) {
    throw new Error('fileAccess must be an explicit array of read, write, and/or list');
  }
  const computerHost = validateComputerHost(value.computerHost);
  const skillRoots =
    value.skillRoots === 'conventional' ? conventionalSkillRoots() : (value.skillRoots ?? []);
  if (!Array.isArray(skillRoots) || skillRoots.length > SKILL_INVENTORY_LIMITS.roots)
    throw new Error('skillRoots must be conventional or at most eight absolute directories');
  const localSkillRoots = [
    ...new Set(skillRoots.map((root) => resolve(absolute(root, 'Skill root')))),
  ];
  if (
    localSkillRoots.some(
      (root) => root === '/' || root.length > 4096 || /[\x00-\x1f\x7f]/.test(root),
    )
  )
    throw new Error('Skill roots must name bounded directories, not the filesystem root');
  if (value.generalExecution !== undefined && typeof value.generalExecution !== 'boolean')
    throw new Error('generalExecution must be a boolean');
  if (
    4 +
      (computerHost ? 1 : 0) +
      Object.keys(workspaces).length +
      Object.keys(commands).length * 2 +
      Object.keys(engines).length * 2 +
      fileAccess.length >
    200
  ) {
    throw new Error('Configuration exceeds the coordinator capability inventory limit');
  }
  if (platform() === 'win32') throw new Error('This worker requires POSIX process groups');
  if (value.approvals !== undefined && typeof value.approvals !== 'boolean')
    throw new Error('approvals must be a boolean');
  return {
    coordinatorUrl: coordinator.origin,
    name: value.name.trim(),
    stateDir,
    workspaces,
    commands,
    engines,
    approvals: value.approvals === true,
    fileAccess: [...new Set(fileAccess)],
    profile: 'trusted-host',
    computerHost,
    generalExecution: value.generalExecution === true,
    skillRoots: localSkillRoots,
  };
}

export function loadConfig(path: string) {
  if (statSync(path).size > 128 * 1024) throw new Error('Worker config exceeds 128 KiB');
  return validateConfig(JSON.parse(readFileSync(path, 'utf8')));
}
