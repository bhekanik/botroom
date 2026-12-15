export const COMPUTER_HOST = 'computer:host';
export const GENERAL_EXECUTION = 'exec:general';

export function capabilityWords(capability: string): string {
  const [kind, ...rest] = capability.split(':');
  const name = rest.join(':');
  switch (kind) {
    case 'workspace':
      return `Folder “${name}”`;
    case 'engine':
      return name === 'claude' ? 'Claude Code' : name === 'codex' ? 'Codex' : name;
    case 'auth':
      return `${name === 'claude' ? 'Claude Code' : name === 'codex' ? 'Codex' : name} signed in`;
    case 'tool':
      return `${name} tool`;
    case 'approval':
      return name === 'native' ? 'Asks you before agent actions' : `Approvals: ${name}`;
    case 'computer':
      return name === 'host' ? 'Hosts bot computers' : capability;
    case 'profile':
      return name === 'trusted-host' ? 'Runs as your user' : name;
    case 'exec':
      return name === 'general' ? 'Can run any command' : capability;
    default:
      return capability;
  }
}

const PLATFORMS: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };
export function platformWords(platform: string | null): string | null {
  if (!platform) return null;
  return Object.hasOwn(PLATFORMS, platform) ? PLATFORMS[platform]! : platform;
}

export function capabilitySummary(capabilities: string[]): string[] {
  const has = (c: string) => capabilities.includes(c);
  const folders = capabilities
    .filter((c) => c.startsWith('workspace:'))
    .map((c) => `“${c.slice('workspace:'.length)}”`);
  const out: string[] = [];
  if (folders.length)
    out.push(`${folders.length === 1 ? 'Folder' : 'Folders'} ${folders.join(', ')}`);
  for (const c of capabilities) {
    const [kind, ...rest] = c.split(':');
    const name = rest.join(':');
    if (kind === 'engine')
      out.push(`${capabilityWords(c)}${has(`auth:${name}`) ? ', signed in' : ''}`);
    else if (kind === 'tool') out.push(`${name}${has(`auth:${name}`) ? ', signed in' : ''}`);
    else if (kind === 'approval' || c === COMPUTER_HOST || c === GENERAL_EXECUTION)
      out.push(capabilityWords(c));
  }
  return out;
}

export function readyCapabilities(granted: string[], advertised: string[]): string[] {
  const available = new Set(granted);
  return advertised.filter((capability) => available.has(capability));
}

export type MyThingsChoice = {
  folders: string[];
  tools: string[];
  agents: ('codex' | 'claude')[];
  askFirst: boolean;
};

const NAME = /^[a-zA-Z0-9_.-]{1,120}$/;
export const validName = (value: string) => NAME.test(value);

export function names(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

export function enrollmentCapabilities(choice: MyThingsChoice): string[] {
  const out = [
    ...choice.folders.map((folder) => `workspace:${folder}`),
    ...choice.tools.flatMap((tool) => [`tool:${tool}`, `auth:${tool}`]),
    ...choice.agents.flatMap((agent) => [`engine:${agent}`, `auth:${agent}`]),
  ];
  if (choice.askFirst && choice.agents.length) out.push('approval:native');
  return [...new Set(out)];
}

const ENGINE_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex' };
const engineName = (id: string) => (Object.hasOwn(ENGINE_NAMES, id) ? ENGINE_NAMES[id]! : id);
const FILE_ACTIONS: Record<string, string> = {
  read: 'reading files',
  write: 'writing files',
  list: 'listing files',
};

function requirementWords(capability: string): string {
  const [kind, ...rest] = capability.split(':');
  const name = rest.join(':');
  if (!name) return capability;
  switch (kind) {
    case 'tool':
      return `the ${name} tool`;
    case 'workspace':
      return `the ${name} folder`;
    case 'auth':
      return `a signed-in ${engineName(name)}`;
    case 'engine':
      return engineName(name);
    case 'file':
      return Object.hasOwn(FILE_ACTIONS, name) ? FILE_ACTIONS[name]! : `file ${name} access`;
    case 'computer':
      return name === 'host' ? 'hosting bot computers' : capability;
    case 'approval':
      return name === 'native' ? 'asking before agent actions' : capability;
    case 'exec':
      return name === 'general' ? 'full access to run any command' : capability;
    default:
      return capability;
  }
}

export function joinWords(items: readonly string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export const requirementsWords = (capabilities: readonly string[]) =>
  joinWords(capabilities.map(requirementWords));
