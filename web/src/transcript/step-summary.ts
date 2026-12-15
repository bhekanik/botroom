import type { Step } from './transcript-rows';
import type { StepState } from './work';

type Kind = 'command' | 'search' | 'read' | 'computerTask' | 'teammate' | 'knowledge' | 'tool';

const KIND_OF = new Map<string, Kind>([
  ['computer_run', 'command'],
  ['worker_command', 'command'],
  ['web_search', 'search'],
  ['web_read', 'read'],
  ['native_agent', 'computerTask'],
  ['message_bot', 'teammate'],
  ['knowledge_search', 'knowledge'],
  ['knowledge_read', 'knowledge'],
  ['knowledge_source', 'knowledge'],
]);

export const TASK_RESULT_STEP = 'task_result';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const times = (n: number) => (n === 1 ? '' : n === 2 ? ' twice' : ` ${n} times`);

const PHRASE = {
  command: (n) => `ran ${plural(n, 'command', 'commands')}`,
  search: (n) => `searched the web${times(n)}`,
  read: (n) => `read ${plural(n, 'page', 'pages')}`,
  computerTask: (n) => `ran ${plural(n, 'task', 'tasks')} on a computer`,
  teammate: (n) => `asked a teammate${times(n)}`,
  knowledge: (n) => `checked notes${times(n)}`,
  tool: (n) => `used ${plural(n, 'tool', 'tools')}`,
} satisfies Record<Kind, (n: number) => string>;

function kindOf(name: string): Kind | null {
  if (name === TASK_RESULT_STEP) return null;
  return KIND_OF.get(name) ?? 'tool';
}

const NOT_RUN = new Set<StepState>([
  'Cancelled',
  'Denied',
  'Expired / changed',
  'Unsupported / setup needed',
]);
const WAITING = new Set<StepState>(['Needs approval', 'Needs your answer', 'Pending']);

export function stepCounts(steps: readonly Step[]): string {
  const counts = new Map<Kind, number>();
  let waiting = 0,
    notRun = 0;
  for (const step of steps) {
    const kind = kindOf(step.name);
    if (!kind) continue;
    if (WAITING.has(step.status)) waiting++;
    else if (NOT_RUN.has(step.status)) notRun++;
    else counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, n]) => PHRASE[kind](n));
  if (waiting) parts.push(`${plural(waiting, 'step', 'steps')} waiting`);
  if (notRun) parts.push(`${notRun} not run`);
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
