import { homedir } from 'node:os';
import { nativeProgress } from './native-leases.ts';
import { boundedArgs, cappedText, runProcess, sanitizedEnv } from '../process.ts';
import { runNative } from '../native.ts';
import { botHome } from '../bot-home.ts';
import { readPageBundle } from '../page-bundle.ts';
import { connectorArgv, runCreate, validateConnectorJob } from '../protocol/connector-registry.ts';
import { isConnectorCreate } from '../protocol/connector-creates.ts';
import { readTabs } from '../browser-tabs.ts';
import { runT3Code } from '../t3-code.ts';
import { fileOperation } from './files.ts';
import { validName } from './names.ts';
import { resolveHostDirectory, resolveWorkspace } from './paths.ts';
import type { WorkerAgent } from '../agent.ts';
import type { NativeDefinition } from '../native.ts';
import type { ConnectorRun } from '../protocol/connector-registry.ts';
import type {
  ConnectorJob,
  DispatchedJob,
  JobResult,
  PageJob,
  ShellJob,
  TerminalStatus,
} from './messages.ts';
import type { JobRow, SessionRow } from './rows.ts';

export async function perform(
  agent: WorkerAgent,
  job: DispatchedJob,
  signal: AbortSignal,
): Promise<JobResult> {
  if (!Number.isSafeInteger(job.deadline) || job.deadline <= Date.now())
    throw new Error('Job deadline has expired');
  if (signal.aborted) throw new Error('Job cancelled before execution');
  if (job.kind === 'file') return fileOperation(agent.config, job);
  if (job.kind === 'shell') return agent.shell(job, signal);
  if (job.kind === 'page') return agent.pageBundle(job, signal);
  if (job.kind === 'connector') return agent.connector(job, signal);
  if (job.kind === 'browser_tabs') return readTabs(job, { signal });
  if (job.kind === 't3_code') {
    const binary = await agent.installedBinary('t3');
    if (!binary) throw new Error('t3 is not installed on this computer');
    return runT3Code(binary, job, {
      personHome: agent.personHome(),
      loginPath: await agent.loginPath(),
      signal,
    });
  }
  const fullAccess = job.fullAccess === true;
  if (fullAccess && !agent.config.generalExecution)
    throw new Error('General execution is not enabled in this computer’s config');
  if (job.workspaceId === '~' && !fullAccess)
    throw new Error('The home workspace needs general execution');
  const cwd =
    job.workspaceId === '~'
      ? resolveHostDirectory(undefined)
      : resolveWorkspace(agent.config, job.workspaceId, job.cwd);
  if (job.kind === 'command') {
    if (!validName(job.command) || !Object.hasOwn(agent.config.commands, job.command))
      throw new Error('Command name is not configured');
    const command = agent.config.commands[job.command]!;
    const args = boundedArgs([...command.args, ...boundedArgs(job.args)]);
    const result = await runProcess(command.binary, args, {
      cwd,
      signal,
      deadline: job.deadline,
      env: sanitizedEnv(),
      onStdout: (chunk) =>
        agent.event(job.id, 'stdout', { text: chunk.toString('utf8').slice(0, 3000) }),
      onStderr: (chunk) =>
        agent.event(job.id, 'stderr', { text: chunk.toString('utf8').slice(0, 3000) }),
    });
    const output = cappedText();
    output.append(result.stdout);
    output.append(result.stderr);
    return {
      exitCode: result.exitCode,
      signal: result.signal,
      reason: result.reason,
      error: result.error,
      output: output.text,
      truncated: result.truncated || output.truncated,
    };
  }
  if (job.kind !== 'agent' || !Object.hasOwn(agent.config.engines, job.engine))
    throw new Error('Native engine is not configured');
  if (typeof job.prompt !== 'string' || !job.prompt.trim() || Buffer.byteLength(job.prompt) > 65536)
    throw new Error('Agent prompt must be 1–65536 bytes');
  if (
    job.model !== undefined &&
    (typeof job.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(job.model))
  )
    throw new Error('Invalid model ID');
  if (job.sessionId) {
    if (
      typeof job.sessionId !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(job.sessionId)
    )
      throw new Error('Invalid native session ID');
    const session = agent.db.prepare('SELECT * FROM sessions WHERE id=?').get(job.sessionId) as
      | SessionRow
      | undefined;
    if (
      !session ||
      session.engine !== job.engine ||
      session.cwd !== cwd ||
      session.model !== (job.model || null)
    )
      throw new Error('Native session affinity mismatch');
  }
  const env = await agent.nativeEnvironment(job);
  return runNative(job.engine, agent.config.engines[job.engine] as NativeDefinition, job, {
    cwd,
    signal,
    env,
    ...(agent.approvalsFor(job)
      ? { requestApproval: (request) => agent.requestApproval(job, request, signal) }
      : {}),
    onEvent: (type, payload) => agent.event(job.id, type, payload),
    lease: agent.active?.id === job.id ? agent.active.lease : undefined,
    onProgress: (progress) => nativeProgress(agent, job.id, progress),
    onSession: (id) => {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(id))
        throw new Error('Invalid native session ID');
      const session = agent.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as
        | SessionRow
        | undefined;
      if (
        session &&
        (session.engine !== job.engine ||
          session.cwd !== cwd ||
          session.model !== (job.model || null))
      )
        throw new Error('Native session affinity mismatch');
      agent.db
        .prepare('INSERT OR IGNORE INTO sessions VALUES (?,?,?,?)')
        .run(id, job.engine, cwd, job.model || null);
    },
  });
}

export async function connector(
  agent: WorkerAgent,
  job: ConnectorJob,
  signal: AbortSignal,
): Promise<JobResult> {
  const { cli } = validateConnectorJob(job);
  const binary = await agent.connectorBinary(cli);
  if (!binary) throw new Error(`${cli} is not installed on this computer`);
  const run: ConnectorRun = async (argv) => {
    const result = await runProcess(binary, argv, {
      cwd: homedir(),
      signal,
      deadline: job.deadline,
      env: { ...sanitizedEnv(), HOME: homedir() },
    });
    const output = cappedText();
    output.append(result.stdout);
    if (result.exitCode !== 0) output.append(result.stderr);
    return {
      exitCode: result.exitCode,
      signal: result.signal,
      reason: result.reason,
      error: result.error,
      output: output.text,
      truncated: result.truncated || output.truncated,
    };
  };
  return isConnectorCreate(job.operation) ? runCreate(job, run) : run(connectorArgv(job));
}

export async function pageBundle(
  agent: WorkerAgent,
  job: PageJob,
  signal: AbortSignal,
): Promise<JobResult> {
  if (!agent.config.generalExecution)
    throw new Error('General execution is not enabled in this computer’s config');
  const generation = (agent.row(job.id) as JobRow).generation,
    socket = agent.socket;
  let index = 0;
  const bundle = await readPageBundle({
    home: botHome(agent.config.stateDir, job.botId),
    path: job.path,
    signal,
    emit: (chunk) =>
      agent.sendAwaited(
        {
          type: 'page_chunk',
          jobId: job.id,
          generation,
          index: index++,
          data: chunk.toString('base64'),
        },
        socket,
      ),
  });
  return { exitCode: 0, bundle };
}

export async function shell(
  agent: WorkerAgent,
  job: ShellJob,
  signal: AbortSignal,
): Promise<JobResult> {
  if (!agent.config.generalExecution)
    throw new Error('General execution is not enabled in this computer’s config');
  if (
    typeof job.command !== 'string' ||
    !job.command.trim() ||
    job.command.length > 16000 ||
    job.command.includes('\0')
  )
    throw new Error('Shell command must be 1–16000 characters');
  if (!Number.isSafeInteger(job.timeoutMs) || job.timeoutMs < 1000 || job.timeoutMs > 600_000)
    throw new Error('Invalid shell timeout');
  const workspaceRoot =
    typeof job.workspaceId === 'string' && Object.hasOwn(agent.config.workspaces, job.workspaceId)
      ? agent.config.workspaces[job.workspaceId]!
      : null;
  const cwd =
    typeof job.cwd === 'string' && job.cwd.trim()
      ? resolveHostDirectory(job.cwd, workspaceRoot ?? agent.personHome())
      : (workspaceRoot ?? resolveHostDirectory(job.cwd, agent.personHome()));
  const env = await agent.shellEnvironment(job);
  const result = await runProcess(agent.shellBinary(), ['-c', job.command], {
    cwd,
    signal,
    deadline: Math.min(job.deadline, Date.now() + job.timeoutMs),
    env,
    onStdout: (chunk) =>
      agent.event(job.id, 'stdout', { text: chunk.toString('utf8').slice(0, 3000) }),
    onStderr: (chunk) =>
      agent.event(job.id, 'stderr', { text: chunk.toString('utf8').slice(0, 3000) }),
  });
  const output = cappedText();
  output.append(result.stdout);
  output.append(result.stderr);
  return {
    exitCode: result.exitCode,
    signal: result.signal,
    reason: result.reason,
    error: result.error,
    output: output.text,
    truncated: result.truncated || output.truncated,
  };
}

export function finish(agent: WorkerAgent, id: string, status: TerminalStatus, result: JobResult) {
  if (Array.isArray(result.entries)) {
    while (Buffer.byteLength(JSON.stringify(result)) > 60 * 1024 && result.entries.length) {
      result.entries.pop();
      result.truncated = true;
    }
  }
  if (Buffer.byteLength(JSON.stringify(result)) > 60 * 1024 && typeof result.output === 'string') {
    const output = result.output;
    result = { ...result, truncated: true };
    let low = 0;
    let high = output.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      result.output = output.slice(0, middle);
      if (Buffer.byteLength(JSON.stringify(result)) <= 60 * 1024) low = middle;
      else high = middle - 1;
    }
    result.output = output.slice(0, low);
  }
  agent.db
    .prepare('UPDATE jobs SET status=?,result=? WHERE id=?')
    .run(status, JSON.stringify(result), id);
  agent.db
    .prepare("UPDATE approvals SET decision='invalidated' WHERE job_id=? AND decision IS NULL")
    .run(id);
  for (const waiting of agent.pendingApprovals.values())
    if (waiting.jobId === id) waiting.resolve(false);
  agent.sendCompletion(agent.row(id) as JobRow);
}
