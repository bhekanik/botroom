import { commandReachesNetwork } from '../computers/index.ts';
import type { Job, Timestamp } from './job-records.ts';
import type { Execution } from './execution.ts';

export type JobEvent = {
  id: number;
  jobId: string;
  workerSequence: number | null;
  kind: string;
  payload: unknown;
  created: Timestamp;
};
type EventRow = Omit<JobEvent, 'payload'> & { payload: string };

const NATIVE_WEB_TOOL =
  /^(WebFetch|WebSearch)$|^mcp__.*(web|fetch|search|brows|http|url|crawl|scrap)/i;
const NATIVE_WEB_ITEMS = new Set(['webSearch', 'mcpToolCall']);
export const EVENT_CAP = 300,
  TOOL_EVENT_CAP = 1000;
export const NATIVE_TOOL_EVENTS = ['tool', 'native_item'];

const UNEXECUTED_JOB_STATUSES = new Set([
  'queued',
  'waiting_approval',
  'waiting_worker',
  'waiting_dependency',
]);

export function broughtOutsideContent(ex: Execution, job: Job | null | undefined) {
  if (!job) return false;
  if (job.input.kind === 'agent') return ex.nativeUsedWeb(job.id);
  if (UNEXECUTED_JOB_STATUSES.has(job.status) || (!job.dispatchedAt && job.status !== 'completed'))
    return false;
  if (['connector', 'browser_tabs', 't3_code'].includes(job.input.kind)) return true;
  if (job.input.kind === 'shell')
    return commandReachesNetwork(job.input.command, job.input.cwd ?? null);
  if (job.input.kind === 'command')
    return commandReachesNetwork([job.input.command, ...(job.input.args ?? [])].join(' '));
  return false;
}
export function nativeUsedWeb(ex: Execution, jobId: string) {
  const rows = ex.db
    .prepare(`SELECT kind, json_extract(payload,'$.name') AS name, json_extract(payload,'$.type') AS type FROM execution_events
      WHERE jobId=? AND kind IN (${NATIVE_TOOL_EVENTS.map(() => '?').join(',')})`)
    .all(jobId, ...NATIVE_TOOL_EVENTS) as {
    kind: string;
    name: string | null;
    type: string | null;
  }[];
  if (rows.length >= TOOL_EVENT_CAP) return true;
  return rows.some((row) =>
    row.kind === 'tool'
      ? row.name == null || NATIVE_WEB_TOOL.test(String(row.name))
      : row.type == null || NATIVE_WEB_ITEMS.has(row.type),
  );
}
export function events(ex: Execution, jobId: string, after = 0): JobEvent[] {
  if (!Number.isSafeInteger(after) || after < 0) throw new Error('Invalid event cursor.');
  return (
    ex.db
      .prepare('SELECT * FROM execution_events WHERE jobId=? AND id>? ORDER BY id LIMIT 100')
      .all(jobId, after) as EventRow[]
  ).map((e) => ({ ...e, payload: JSON.parse(e.payload) }));
}
export function event(
  ex: Execution,
  jobId: string,
  kind: string,
  payload: unknown = {},
  sequence: number | null = null,
) {
  const json = JSON.stringify(payload ?? {}).slice(0, 16000);
  let bounded;
  try {
    bounded = JSON.parse(json);
  } catch {
    bounded = { truncated: true };
  }
  ex.db
    .prepare(
      'INSERT OR IGNORE INTO execution_events(jobId,workerSequence,kind,payload,created) VALUES (?,?,?,?,?)',
    )
    .run(jobId, sequence, kind, JSON.stringify(bounded), ex.now());
}
