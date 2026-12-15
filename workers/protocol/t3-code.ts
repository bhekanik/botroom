export const T3_CODE_CAPABILITY = 'tool:t3_code';
export const T3_CODE_ACTIONS = Object.freeze(['start', 'send', 'show', 'list'] as const);
export const T3_CODE_LIMITS = Object.freeze({
  promptChars: 24_000,
  projectChars: 1000,
  titleChars: 200,
  refChars: 200,
  options: 16,
  messages: 50,
  defaultMessages: 6,
  listLimit: 50,
  defaultListLimit: 20,
  messageTextChars: 4000,
  summaryBytes: 36_000,
  startGraceMs: 20_000,
});

export type T3CodeAction = (typeof T3_CODE_ACTIONS)[number];
export type T3CodeStartJob = {
  action: 'start';
  project: string;
  prompt: string;
  provider?: string;
  model?: string;
  options?: string[];
  worktree?: string;
  branch?: string;
  title?: string;
  generateTitle?: boolean;
};
export type T3CodeSendJob = {
  action: 'send';
  threadId: string;
  prompt: string;
};
export type T3CodeShowJob = {
  action: 'show';
  threadId: string;
  messages: number;
};
export type T3CodeListJob = {
  action: 'list';
  project: string;
  limit: number;
};
export type T3CodeJob = T3CodeStartJob | T3CodeSendJob | T3CodeShowJob | T3CodeListJob;
export type T3CodeJobRequest = {
  action?: unknown;
  project?: unknown;
  threadId?: unknown;
  prompt?: unknown;
  provider?: unknown;
  model?: unknown;
  options?: unknown;
  worktree?: unknown;
  branch?: unknown;
  title?: unknown;
  generateTitle?: unknown;
  messages?: unknown;
  limit?: unknown;
};

export type T3PullRequestSummary = {
  url: string | null;
  number: number | null;
  title: string | null;
  state: string | null;
};
export type T3ThreadSummary = {
  threadId: string;
  projectId: string | null;
  title: string | null;
  link: string | null;
  status: string | null;
  latestRunId: string | null;
  activeRunId: string | null;
  providerInstanceId: string | null;
  model: string | null;
  branch: string | null;
  worktreePath: string | null;
  pendingRequestCount: number;
  blockedOnThreadWait: boolean;
  settled: boolean;
  pendingBackgroundTasks: number;
  linkedPullRequest: T3PullRequestSummary | null;
  pullRequests: T3PullRequestSummary[];
  updatedAt: string | null;
};
export type T3ThreadMessage = {
  role: string;
  runId: string | null;
  text: string;
};
export type T3ThreadSnapshot = {
  thread: T3ThreadSummary;
  messages: T3ThreadMessage[];
  error: string | null;
};
export type T3WatchOutcome = {
  state: 'running' | 'completed' | 'needs_input' | 'failed';
  reason: string;
};

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const PROVIDER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/;
const OPTION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}=[^\0\r\n]{1,120}$/;
const CONTROL = /[\x00-\x1f\x7f]/;

function requiredText(value: unknown, label: string, max: number, allowNewlines = false): string {
  if (typeof value !== 'string') throw new Error(`${label} must be a string.`);
  const text = allowNewlines ? value.trim() : value.trim();
  if (!text || text.length > max) throw new Error(`${label} must be 1–${max} characters.`);
  if (allowNewlines ? text.includes('\0') : CONTROL.test(text))
    throw new Error(`${label} contains unsupported control characters.`);
  return text;
}

function safeArg(value: unknown, label: string, max: number): string {
  const text = requiredText(value, label, max);
  if (text.startsWith('-')) throw new Error(`${label} must not start with "-".`);
  return text;
}

function boundedInt(value: unknown, fallback: number, min: number, max: number, label: string) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
    throw new Error(`${label} must be an integer between ${min} and ${max}.`);
  return value as number;
}

export function validateT3CodeJob(input: T3CodeJobRequest | null | undefined): T3CodeJob {
  const action = input?.action;
  if (typeof action !== 'string' || !(T3_CODE_ACTIONS as readonly string[]).includes(action))
    throw new Error('Choose a T3 Code action: start, send, show, or list.');

  if (action === 'start') {
    const project = safeArg(input?.project, 'Project', T3_CODE_LIMITS.projectChars);
    const prompt = requiredText(input?.prompt, 'Prompt', T3_CODE_LIMITS.promptChars, true);
    const job: T3CodeStartJob = { action: 'start', project, prompt };
    if (input?.provider !== undefined) {
      if (typeof input.provider !== 'string' || !PROVIDER.test(input.provider.trim()))
        throw new Error('Provider must be a valid T3 Code provider instance ID.');
      job.provider = input.provider.trim();
    }
    if (input?.model !== undefined) {
      if (typeof input.model !== 'string' || !MODEL.test(input.model.trim()))
        throw new Error('Model must be a valid T3 Code model slug.');
      job.model = input.model.trim();
    }
    if (job.provider && !job.model) throw new Error('Pass model together with provider.');
    if (input?.options !== undefined) {
      if (!Array.isArray(input.options) || input.options.length > T3_CODE_LIMITS.options)
        throw new Error(`Pass at most ${T3_CODE_LIMITS.options} model options.`);
      const options = input.options.map((entry) => {
        if (typeof entry !== 'string' || !OPTION.test(entry.trim()))
          throw new Error('Each model option must have the form id=value.');
        return entry.trim();
      });
      if (options.length) {
        if (!job.provider || !job.model)
          throw new Error('Model options require both provider and model.');
        job.options = options;
      }
    }
    if (input?.worktree !== undefined)
      job.worktree = safeArg(input.worktree, 'Worktree base', T3_CODE_LIMITS.refChars);
    if (input?.branch !== undefined) {
      if (!job.worktree)
        throw new Error('Pass worktree (for example origin/main) when naming a branch.');
      job.branch = safeArg(input.branch, 'Branch', T3_CODE_LIMITS.refChars);
    }
    if (input?.title !== undefined)
      job.title = requiredText(input.title, 'Title', T3_CODE_LIMITS.titleChars);
    if (input?.generateTitle !== undefined) {
      if (typeof input.generateTitle !== 'boolean')
        throw new Error('generateTitle must be a boolean.');
      job.generateTitle = input.generateTitle;
    }
    return job;
  }

  if (action === 'send') {
    const threadId = requiredText(input?.threadId, 'Thread ID', 200);
    if (!ID.test(threadId)) throw new Error('Invalid T3 Code thread ID.');
    const prompt = requiredText(input?.prompt, 'Prompt', T3_CODE_LIMITS.promptChars, true);
    return { action: 'send', threadId, prompt };
  }

  if (action === 'show') {
    const threadId = requiredText(input?.threadId, 'Thread ID', 200);
    if (!ID.test(threadId)) throw new Error('Invalid T3 Code thread ID.');
    const messages = boundedInt(
      input?.messages,
      T3_CODE_LIMITS.defaultMessages,
      1,
      T3_CODE_LIMITS.messages,
      'messages',
    );
    return { action: 'show', threadId, messages };
  }

  const project = safeArg(input?.project, 'Project', T3_CODE_LIMITS.projectChars);
  const limit = boundedInt(
    input?.limit,
    T3_CODE_LIMITS.defaultListLimit,
    1,
    T3_CODE_LIMITS.listLimit,
    'limit',
  );
  return { action: 'list', project, limit };
}

function expandProject(project: string, personHome?: string): string {
  if (!personHome) return project;
  if (project === '~') return personHome;
  if (project.startsWith('~/')) return `${personHome}${project.slice(1)}`;
  return project;
}

export function t3CodeArgv(
  job: T3CodeJob,
  personHome?: string,
): { argv: string[]; stdin?: string } {
  if (job.action === 'start') {
    const argv = ['thread', 'start', '--json'];
    if (job.title) argv.push('--title', job.title);
    if (job.generateTitle ?? !job.title) argv.push('--generate-title');
    if (job.provider) argv.push('--provider', job.provider);
    if (job.model) argv.push('--model', job.model);
    for (const option of job.options ?? []) argv.push('--option', option);
    if (job.worktree) argv.push('--worktree', job.worktree);
    if (job.branch) argv.push('--branch', job.branch);
    argv.push(expandProject(job.project, personHome), '-');
    return { argv, stdin: job.prompt };
  }
  if (job.action === 'send') {
    return {
      argv: ['thread', 'send', '--json', job.threadId, '-'],
      stdin: job.prompt,
    };
  }
  if (job.action === 'show') {
    return {
      argv: ['thread', 'show', '--json', '--messages', String(job.messages), job.threadId],
    };
  }
  return {
    argv: ['thread', 'list', '--json', '--project', expandProject(job.project, personHome)],
  };
}

export function parseT3Json(stdout: string): unknown {
  const trimmed = stdout.trim();
  if (!trimmed) throw new Error('T3 Code returned empty output.');
  try {
    return JSON.parse(trimmed);
  } catch {}
  const lines = trimmed.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trimStart();
    if (!line.startsWith('{') && !line.startsWith('[')) continue;
    const candidate = lines.slice(index).join('\n').trim();
    try {
      return JSON.parse(candidate);
    } catch {}
  }
  throw new Error('T3 Code returned unreadable JSON.');
}

const str = (value: unknown, max = 500): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function pullRequest(raw: unknown): T3PullRequestSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const url = str(record.url, 1000);
  const number = num(record.number);
  const title = str(record.title, 300);
  const state = str(record.state, 60);
  if (!url && number === null && !title) return null;
  return { url, number, title, state };
}

export function normalizeT3Thread(raw: unknown): T3ThreadSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const threadId = str(record.threadId ?? record.id, 200);
  if (!threadId) return null;
  const pullRequests = Array.isArray(record.pullRequests)
    ? record.pullRequests
        .map(pullRequest)
        .filter((item): item is T3PullRequestSummary => item !== null)
        .slice(0, 10)
    : [];
  return {
    threadId,
    projectId: str(record.projectId, 200),
    title: str(record.title, 200),
    link: str(record.link, 1000),
    status: str(record.status, 60),
    latestRunId: str(record.latestRunId ?? record.runId, 200),
    activeRunId: str(record.activeRunId, 200),
    providerInstanceId: str(record.providerInstanceId ?? record.provider, 120),
    model: str(record.model, 120),
    branch: str(record.branch, 200),
    worktreePath: str(record.worktreePath, 500),
    pendingRequestCount:
      typeof record.pendingRequestCount === 'number' &&
      Number.isSafeInteger(record.pendingRequestCount) &&
      record.pendingRequestCount > 0
        ? record.pendingRequestCount
        : 0,
    blockedOnThreadWait: record.blockedOnThreadWait === true,
    settled: record.settled === true,
    pendingBackgroundTasks: Array.isArray(record.pendingBackgroundTasks)
      ? record.pendingBackgroundTasks.length
      : 0,
    linkedPullRequest: pullRequest(record.linkedPullRequest),
    pullRequests,
    updatedAt: str(record.updatedAt, 60),
  };
}

export function normalizeT3Show(raw: unknown): T3ThreadSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Unexpected T3 Code thread response.');
  const record = raw as Record<string, unknown>;
  const thread = normalizeT3Thread(record.thread ?? record);
  if (!thread) throw new Error('T3 Code response did not include a thread ID.');
  const messages: T3ThreadMessage[] = [];
  let bytes = 0;
  for (const item of Array.isArray(record.messages) ? record.messages : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const role = str(entry.role, 40) ?? 'unknown';
    const text =
      typeof entry.text === 'string' ? entry.text.slice(0, T3_CODE_LIMITS.messageTextChars) : '';
    const message: T3ThreadMessage = {
      role,
      runId: str(entry.runId, 200),
      text,
    };
    bytes += Buffer.byteLength(JSON.stringify(message));
    if (messages.length >= T3_CODE_LIMITS.messages || bytes > T3_CODE_LIMITS.summaryBytes) break;
    messages.push(message);
  }
  const error =
    typeof record.error === 'string' && record.error.trim()
      ? record.error.trim().slice(0, 1000)
      : record.error && typeof record.error === 'object'
        ? str((record.error as Record<string, unknown>).message, 1000)
        : null;
  return { thread, messages, error };
}

export function normalizeT3List(
  raw: unknown,
  limit: number = T3_CODE_LIMITS.defaultListLimit,
): T3ThreadSummary[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).threads)
      ? ((raw as Record<string, unknown>).threads as unknown[])
      : null;
  if (!list) throw new Error('Unexpected T3 Code thread list response.');
  const out: T3ThreadSummary[] = [];
  let bytes = 0;
  for (const item of list) {
    const normalized = normalizeT3Thread(item);
    if (!normalized) continue;
    bytes += Buffer.byteLength(JSON.stringify(normalized));
    if (out.length >= limit || bytes > T3_CODE_LIMITS.summaryBytes) break;
    out.push(normalized);
  }
  return out;
}

export function classifyT3Watch(
  snapshot: T3ThreadSnapshot,
  watch: { previousRunId?: string | null; startedAt: number },
  now = Date.now(),
): T3WatchOutcome {
  const { thread, error } = snapshot;
  if (thread.pendingRequestCount > 0 || thread.blockedOnThreadWait)
    return {
      state: 'needs_input',
      reason: 'T3 Code thread is waiting for input or approval.',
    };
  if (error || thread.status === 'error' || thread.status === 'failed')
    return {
      state: 'failed',
      reason: error || 'T3 Code thread failed.',
    };
  if (
    thread.status === 'running' ||
    Boolean(thread.activeRunId) ||
    thread.pendingBackgroundTasks > 0
  )
    return {
      state: 'running',
      reason: 'T3 Code thread is still running.',
    };
  if (
    watch.previousRunId &&
    thread.latestRunId === watch.previousRunId &&
    now - watch.startedAt < T3_CODE_LIMITS.startGraceMs
  )
    return {
      state: 'running',
      reason: 'Waiting for T3 Code to start the queued turn.',
    };
  return {
    state: 'completed',
    reason: 'T3 Code thread finished.',
  };
}
