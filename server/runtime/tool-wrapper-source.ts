import { CONNECTION_READS } from '../connectors/index.ts';
import { RESULT_READ, readBackOf } from '../trust/index.ts';
import type {
  OutsideSource,
  CallArgs,
  CallResult,
  ToolWrapperDeps,
} from './tool-wrapper-contracts.ts';

type MarkedSource = OutsideSource & { id: string; at: number; url?: string };

export function createOutsideSource(before: ToolWrapperDeps) {
  const { execution, cloud } = before;
  const UNTRUSTED_READS = new Set([
    'drive_search',
    'calendar_read',
    'sheet_read',
    'web_search',
    'web_read',
    'job_search',
    'ms_todo',
    'cloud_action',
    'home_assistant',
    'starling_read',
    'apple_health',
    'browser_tabs',
    't3_thread',
    'mail_search',
    ...Object.keys(CONNECTION_READS),
  ]);
  const OUTSIDE_SOURCES: Record<string, OutsideSource> = {
    mail_search: { kind: 'mail', name: 'Mail', confidentiality: 'private' },
    ...Object.fromEntries(
      Object.entries(CONNECTION_READS).map(([name, read]) => [
        name,
        { ...read.source, confidentiality: 'private' },
      ]),
    ),
    calendar_read: { kind: 'calendar', name: 'Calendar', confidentiality: 'private' },
    drive_search: { kind: 'drive', name: 'Drive', confidentiality: 'private' },
    sheet_read: { kind: 'sheets', name: 'Sheets', confidentiality: 'private' },
    web_search: { kind: 'web', name: 'Web', confidentiality: 'public' },
    web_read: { kind: 'web', name: 'Web', confidentiality: 'public' },
    job_search: { kind: 'jobs', name: 'Jobs', confidentiality: 'private' },
    home_assistant: { kind: 'home', name: 'Home', confidentiality: 'private' },
    starling_read: { kind: 'bank', name: 'Starling', confidentiality: 'private' },
    apple_health: { kind: 'health', name: 'Apple Health', confidentiality: 'private' },
    ms_todo: { kind: 'todo', name: 'To Do', confidentiality: 'private' },
    browser_tabs: { kind: 'browser', name: 'Browser tabs', confidentiality: 'private' },
    t3_thread: { kind: 'command', name: 'T3 Code', confidentiality: 'private' },
  };
  function sourceUrl(name: string, args: CallArgs, result: CallResult): string | null {
    const browsed =
      name === 'cloud_action' && args?.action?.type === 'browse' && result?.ok === true;
    const candidate = browsed
      ? result.url
      : name === 'web_read'
        ? args?.url
        : name === 'sheet_read'
          ? args?.spreadsheet
          : null;
    if (typeof candidate !== 'string' || candidate.length > 2048) return null;
    try {
      const url = new URL(candidate);
      return url.protocol === 'https:' ? url.href : null;
    } catch {
      return null;
    }
  }
  function outsideSource(
    name: string,
    args: CallArgs,
    result: CallResult,
    taskId: string,
    chatId: string,
  ): MarkedSource {
    if (name === RESULT_READ) {
      const origin = typeof result === 'string' ? readBackOf(result)?.tool : undefined;
      if (origin) return outsideSource(origin, args, result, taskId, chatId);
    }
    if (name === 'public_research')
      return {
        kind: 'web',
        id: taskId,
        name: 'Public research',
        at: Date.now(),
        confidentiality: 'public',
      };
    const known = OUTSIDE_SOURCES[name];
    const command =
      name === 'computer_run'
        ? args?.command
        : name === 'job_status'
          ? execution.job(args?.jobId)?.input?.command
          : null;
    const mail =
      (name === 'job_status' && execution.job(args?.jobId)?.input?.operation === 'mail_search') ||
      (typeof command === 'string' && /^\s*mxr(\s|$)/.test(command));
    const computer =
      name === 'cloud_action' && cloud.publicComputer(args?.jobId, chatId)
        ? { kind: 'command', name: 'Public computer', confidentiality: 'public' }
        : null;
    const source =
      known ??
      computer ??
      (mail
        ? { kind: 'mail', name: 'Mail', confidentiality: 'private' }
        : { kind: 'command', name: 'Computer', confidentiality: 'private' });
    const id = ['worker_command', 'native_agent'].includes(name)
      ? result?.id
      : name === 'job_status'
        ? args.jobId
        : taskId;
    const url = sourceUrl(name, args, result);
    return {
      kind: source.kind,
      id: String(id ?? taskId),
      name: source.name,
      at: Date.now(),
      confidentiality: source.confidentiality as OutsideSource['confidentiality'],
      ...(url ? { url } : {}),
    };
  }
  return { UNTRUSTED_READS, outsideSource };
}
