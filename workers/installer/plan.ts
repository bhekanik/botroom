import type { WorkerConfigInput } from '../agent/config.ts';

export type InstallPlan = {
  access: string;
  capabilities: string[];
};
export type Answers = {
  name: string;
  folders: Record<string, string>;
  scratch: string;
  stateDir: string;
  binaries: Record<string, string>;
  computerHost?: WorkerConfigInput['computerHost'];
};
export type Wanted = {
  folders: string[];
  tools: string[];
  engines: string[];
  approvals: boolean;
  hosting: boolean;
};

const named = (capabilities: string[], kind: string) =>
  capabilities
    .filter((item) => item.startsWith(`${kind}:`))
    .map((item) => item.slice(kind.length + 1));

export function wantedFrom(plan: InstallPlan): Wanted {
  const engines = named(plan.capabilities, 'engine').filter((name) =>
    ['codex', 'claude'].includes(name),
  );
  return {
    folders: named(plan.capabilities, 'workspace'),
    tools: named(plan.capabilities, 'tool').filter((name) => !engines.includes(name)),
    engines,
    approvals: plan.capabilities.includes('approval:native'),
    hosting: plan.capabilities.includes('computer:host'),
  };
}

export function isHostingOnly(plan: InstallPlan, wanted: Wanted = wantedFrom(plan)): boolean {
  return (
    wanted.hosting &&
    plan.access === 'off' &&
    wanted.folders.length === 0 &&
    wanted.tools.length === 0 &&
    wanted.engines.length === 0
  );
}

export function buildConfig(
  coordinatorUrl: string,
  plan: InstallPlan,
  answers: Answers,
): WorkerConfigInput {
  const wanted = wantedFrom(plan);
  const workspaces = Object.keys(answers.folders).length
    ? answers.folders
    : { scratch: answers.scratch };
  const commands = Object.fromEntries(
    wanted.tools.flatMap((tool) =>
      answers.binaries[tool] ? [[tool, { binary: answers.binaries[tool], args: [] }]] : [],
    ),
  );
  const engines = Object.fromEntries(
    wanted.engines.flatMap((engine) =>
      answers.binaries[engine] ? [[engine, { binary: answers.binaries[engine] }]] : [],
    ),
  );
  return {
    coordinatorUrl,
    name: answers.name,
    stateDir: answers.stateDir,
    workspaces,
    commands,
    engines,
    fileAccess: [],
    approvals: wanted.approvals && Object.keys(engines).length > 0,
    generalExecution: plan.access !== 'off',
    ...(answers.computerHost ? { computerHost: answers.computerHost } : {}),
  };
}

export function missingNames(plan: InstallPlan, answers: Answers): string[] {
  const wanted = wantedFrom(plan);
  return [...wanted.tools, ...wanted.engines].filter((name) => !answers.binaries[name]);
}
