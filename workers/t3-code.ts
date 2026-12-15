import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cappedText, runProcess, sanitizedEnv } from './process.ts';
import { sanitizeT3CodeModels, sanitizeT3CodeProjects } from './protocol/coding-harnesses.ts';
import type {
  T3CodeInventory,
  T3CodeModelSummary,
  T3CodeProjectSummary,
} from './protocol/coding-harnesses.ts';
import {
  normalizeT3List,
  normalizeT3Show,
  normalizeT3Thread,
  parseT3Json,
  t3CodeArgv,
  validateT3CodeJob,
} from './protocol/t3-code.ts';
import type { T3CodeJobRequest } from './protocol/t3-code.ts';
import type { JobResult } from './agent/messages.ts';

export type T3CodeProbe = T3CodeInventory;

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean)
      ?.slice(0, 300) ?? ''
  );
}

function t3Env(personHome: string, loginPath: string): NodeJS.ProcessEnv {
  return { ...sanitizedEnv(), HOME: personHome, PATH: loginPath };
}

function parseModelSelection(
  raw: unknown,
  fallbackProvider?: unknown,
): { provider?: string; model?: string } {
  let selection: Record<string, unknown> | null = null;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        selection = parsed as Record<string, unknown>;
      }
    } catch {}
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    selection = raw as Record<string, unknown>;
  }
  const provider =
    typeof selection?.instanceId === 'string'
      ? selection.instanceId
      : typeof selection?.provider === 'string'
        ? selection.provider
        : typeof fallbackProvider === 'string'
          ? fallbackProvider
          : undefined;
  const model = typeof selection?.model === 'string' ? selection.model : undefined;
  return { ...(provider ? { provider } : {}), ...(model ? { model } : {}) };
}

export function readT3CodeMetadata(personHome: string): {
  projects?: T3CodeProjectSummary[];
  models?: T3CodeModelSummary[];
} {
  const dbPath = join(personHome, '.t3', 'userdata', 'statev2.sqlite');
  if (!existsSync(dbPath)) return {};
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const tables = new Set(
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {
            name?: unknown;
          }[]
        )
          .map((row) => row.name)
          .filter((name): name is string => typeof name === 'string'),
      );
      const rawProjects: Array<{
        title?: unknown;
        path?: unknown;
        defaultProvider?: unknown;
        defaultModel?: unknown;
      }> = [];
      const rawModels: Array<{ provider?: unknown; model?: unknown }> = [];
      if (tables.has('projection_projects')) {
        try {
          const rows = db
            .prepare(
              'SELECT title, workspace_root, default_model_selection_json FROM projection_projects WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY pinned_at DESC, updated_at DESC LIMIT 40',
            )
            .all() as Array<{
            title?: unknown;
            workspace_root?: unknown;
            default_model_selection_json?: unknown;
          }>;
          for (const row of rows) {
            if (row.title === 'No project') continue;
            const sel = parseModelSelection(row.default_model_selection_json);
            rawProjects.push({
              title: row.title,
              path: row.workspace_root,
              ...(sel.provider && sel.model
                ? { defaultProvider: sel.provider, defaultModel: sel.model }
                : {}),
            });
            if (sel.provider && sel.model) rawModels.push(sel);
          }
        } catch {}
      }
      if (tables.has('orchestration_v2_projection_threads')) {
        try {
          const rows = db
            .prepare(
              'SELECT provider_instance_id, default_provider, payload_json FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 80',
            )
            .all() as Array<{
            provider_instance_id?: unknown;
            default_provider?: unknown;
            payload_json?: unknown;
          }>;
          for (const row of rows) {
            let payload: Record<string, unknown> | null = null;
            if (typeof row.payload_json === 'string' && row.payload_json.trim()) {
              try {
                const parsed = JSON.parse(row.payload_json);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  payload = parsed as Record<string, unknown>;
                }
              } catch {}
            }
            const sel = parseModelSelection(
              payload?.modelSelection,
              row.provider_instance_id ?? row.default_provider,
            );
            if (sel.provider && sel.model) rawModels.push(sel);
          }
        } catch {}
      }
      if (tables.has('projection_threads')) {
        try {
          const rows = db
            .prepare(
              'SELECT model_selection_json FROM projection_threads WHERE deleted_at IS NULL AND model_selection_json IS NOT NULL ORDER BY updated_at DESC LIMIT 40',
            )
            .all() as Array<{ model_selection_json?: unknown }>;
          for (const row of rows) {
            const sel = parseModelSelection(row.model_selection_json);
            if (sel.provider && sel.model) rawModels.push(sel);
          }
        } catch {}
      }
      const projects = sanitizeT3CodeProjects(rawProjects);
      const models = sanitizeT3CodeModels(rawModels);
      return {
        ...(projects ? { projects } : {}),
        ...(models ? { models } : {}),
      };
    } finally {
      db.close();
    }
  } catch {
    return {};
  }
}

export async function probeT3Code(
  binary: string,
  personHome: string,
  loginPath: string,
): Promise<T3CodeProbe> {
  const env = t3Env(personHome, loginPath);
  const deadline = Date.now() + 5000;
  const status = await runProcess(binary, ['status'], {
    cwd: personHome,
    env,
    deadline,
    outputLimit: 16384,
  });
  const combined = `${status.stdout}\n${status.stderr}`;
  const versionMatch = combined.match(/\bt3@([0-9]+\.[0-9]+\.[0-9A-Za-z.-]+)\b/);
  const hasRuntimeFile = existsSync(join(personHome, '.t3', 'userdata', 'server-runtime.json'));
  const installedHere =
    status.exitCode === 0 &&
    !status.reason &&
    !/installed for another T3 home/i.test(combined) &&
    (/\binstalled\b/i.test(combined) || hasRuntimeFile);
  if (installedHere) {
    return {
      ready: true,
      ...(versionMatch?.[1] ? { version: versionMatch[1] } : {}),
      ...readT3CodeMetadata(personHome),
    };
  }
  if (!hasRuntimeFile) return { ready: false };
  const ver = await runProcess(binary, ['--version'], {
    cwd: personHome,
    env,
    deadline: Date.now() + 3000,
    outputLimit: 4096,
  });
  if (ver.exitCode !== 0 || ver.reason) return { ready: false };
  const parsed = ver.stdout.match(/v?([0-9]+\.[0-9]+\.[0-9A-Za-z.-]+)/)?.[1];
  return {
    ready: true,
    ...(parsed ? { version: parsed } : {}),
    ...readT3CodeMetadata(personHome),
  };
}

export async function runT3Code(
  binary: string,
  job: T3CodeJobRequest & { deadline: number },
  {
    personHome,
    loginPath,
    signal,
  }: { personHome: string; loginPath: string; signal?: AbortSignal },
): Promise<JobResult> {
  const validated = validateT3CodeJob(job);
  const { argv, stdin } = t3CodeArgv(validated, personHome);
  const env = t3Env(personHome, loginPath);
  const result = await runProcess(binary, argv, {
    cwd: personHome,
    signal,
    deadline: job.deadline,
    env,
    ...(stdin !== undefined ? { input: stdin } : {}),
  });
  if (result.exitCode !== 0 || result.reason) {
    const output = cappedText();
    output.append(result.stdout);
    output.append(result.stderr);
    return {
      exitCode: result.exitCode,
      signal: result.signal,
      reason: result.reason,
      error: result.error || firstLine(result.stderr || result.stdout) || 'T3 Code command failed.',
      output: output.text,
      truncated: result.truncated || output.truncated,
    };
  }
  if (validated.action === 'list') {
    const threads = normalizeT3List(parseT3Json(result.stdout), validated.limit);
    return { exitCode: 0, output: JSON.stringify({ action: 'list', threads }) };
  }
  if (validated.action === 'show') {
    const snapshot = normalizeT3Show(parseT3Json(result.stdout));
    return { exitCode: 0, output: JSON.stringify({ action: 'show', ...snapshot }) };
  }
  const parsed = parseT3Json(result.stdout);
  const record =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  let thread = normalizeT3Thread(record?.thread ?? record);
  const threadId = thread?.threadId ?? (validated.action === 'send' ? validated.threadId : null);
  if (!threadId) throw new Error('T3 Code did not return a thread ID.');
  let messages: ReturnType<typeof normalizeT3Show>['messages'] = [];
  let error: string | null = null;
  if ((!thread?.link || !thread?.status) && job.deadline - Date.now() > 2000) {
    const followUp = await runProcess(
      binary,
      ['thread', 'show', '--json', '--messages', '2', threadId],
      { cwd: personHome, signal, deadline: job.deadline, env },
    );
    if (followUp.exitCode === 0 && !followUp.reason) {
      try {
        const snapshot = normalizeT3Show(parseT3Json(followUp.stdout));
        thread = snapshot.thread;
        messages = snapshot.messages;
        error = snapshot.error;
      } catch {}
    }
  }
  return {
    exitCode: 0,
    output: JSON.stringify({
      action: validated.action,
      thread: thread ?? {
        threadId,
        projectId: null,
        title: null,
        link: null,
        status: null,
        latestRunId: null,
        activeRunId: null,
        providerInstanceId: null,
        model: null,
        branch: null,
        worktreePath: null,
        pendingRequestCount: 0,
        blockedOnThreadWait: false,
        settled: false,
        pendingBackgroundTasks: 0,
        linkedPullRequest: null,
        pullRequests: [],
        updatedAt: null,
      },
      messages,
      error,
    }),
  };
}
