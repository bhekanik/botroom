import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { selectTurnReply } from '../../server/conversation/record/reply-text.ts';
import type { PiEntry } from '../../server/conversation/record/pi-entry.ts';
import { createHttpServer } from '../../server/entry/index.ts';
import { createRuntime } from '../../server/runtime/index.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { createLocalComputerProvider } from './local-computer.ts';
import { benchGatewayFromEnv } from '../support/bench-gateway.ts';
import type { RunTelemetry, ToolCallTrace } from './types.ts';

export type Runtime = Awaited<ReturnType<typeof createRuntime>>;

export type BenchmarkEnv = {
  directory: string;
  workspace: string;
  runtime: Runtime;
  server: ReturnType<typeof createHttpServer>;
  worker: WorkerAgent | null;
  workerId: string | null;
  localUrl: string;
  localServer: ReturnType<typeof createServer>;
  close: () => Promise<void>;
};

function which(binary: string): string | null {
  try {
    return execFileSync('which', [binary], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

function initGitWorkspace(workspace: string): void {
  execFileSync('git', ['init', '-q'], { cwd: workspace });
  execFileSync('git', ['config', 'user.email', 'bench@example.test'], { cwd: workspace });
  execFileSync('git', ['config', 'user.name', 'Benchmark'], { cwd: workspace });
  execFileSync('git', ['add', '.'], { cwd: workspace });
  execFileSync('git', ['commit', '-q', '-m', 'init: seed benchmark repo'], { cwd: workspace });
}

type Engines = Partial<Record<'codex' | 'claude', { binary: string }>>;

async function startWorkspaceWorker(
  runtime: Runtime,
  coordPort: number,
  directory: string,
  workspace: string,
) {
  const codexBin = which('codex');
  const claudeBin = which('claude');
  const engines: Engines = {};
  if (codexBin) engines.codex = { binary: codexBin };
  if (claudeBin) engines.claude = { binary: claudeBin };

  const capabilities = [
    'workspace:repo',
    'general:exec',
    'approval:native',
    ...Object.keys(engines).flatMap((engine) => [`engine:${engine}`, `auth:${engine}`]),
  ];

  const { code } = runtime.execution.createEnrollment({
    capabilities,
    botIds: ['*'],
    access: 'full',
  });
  const worker = new WorkerAgent({
    coordinatorUrl: `http://127.0.0.1:${coordPort}`,
    name: 'Workbox Benchmark Worker',
    stateDir: join(directory, 'worker'),
    workspaces: { repo: workspace },
    commands: {},
    engines,
    generalExecution: true,
    approvals: true,
  });
  await worker.start({ enroll: code });
  const workerId = worker.credentials!.workerId;
  const readyDeadline = Date.now() + 20_000;
  while (Date.now() < readyDeadline) {
    const live = runtime.execution.workers().find((w) => w.id === workerId);
    if (live?.online && live.inventory.capabilities?.includes('exec:general')) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  return worker;
}

export async function createBenchmarkEnv(
  options: {
    enableComputer?: boolean;
  } = {},
): Promise<BenchmarkEnv> {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-bench-'));
  const workspace = join(directory, 'repo');
  await mkdir(workspace, { recursive: true });
  await writeFile(
    join(workspace, 'README.md'),
    [
      '# Phoenix Telemetry Service',
      '',
      'Phoenix collects real-time sensor readings from home weather stations and publishes hourly JSON summaries.',
      'Primary entry point: `src/collector.ts`. Default HTTP port: `4920`. Storage backend: SQLite WAL.',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(workspace, 'package.json'),
    JSON.stringify(
      { name: 'phoenix-telemetry', version: '2.4.1', main: 'src/collector.ts' },
      null,
      2,
    ),
    'utf8',
  );
  await writeFile(
    join(workspace, 'job-criteria.txt'),
    'Target base salary: £125k minimum.\nRole level: Staff or Principal TypeScript / Node.js Engineer.\nLocation: London hybrid or UK remote.\n',
    'utf8',
  );
  await writeFile(
    join(workspace, 'flaky.mjs'),
    [
      "import { existsSync, writeFileSync } from 'node:fs';",
      "const marker = '.flaky-tried';",
      'if (!existsSync(marker)) {',
      "  writeFileSync(marker, '1');",
      "  console.error('TRANSIENT_503: upstream busy, retry the same command once');",
      '  process.exit(1);',
      '}',
      "console.log(JSON.stringify({ ok: true, code: 'RECOVERY_ALPHA_77', attempts: 2 }));",
    ].join('\n'),
    'utf8',
  );
  initGitWorkspace(workspace);

  let localHits = 0;
  const localServer = createServer((req, res) => {
    localHits += 1;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/health') {
      res.end(
        JSON.stringify({
          service: 'home-sensor-hub',
          status: 'healthy',
          version: '3.1.4',
          hits: localHits,
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not_found' }));
  });
  localServer.listen(0, '127.0.0.1');
  await once(localServer, 'listening');
  const localPort = (localServer.address() as AddressInfo).port;
  const localUrl = `http://127.0.0.1:${localPort}/health`;

  const tavilyKey = process.env.BOTROOM_BENCH_TAVILY_KEY?.trim() || null;
  const exaKey = process.env.BOTROOM_BENCH_EXA_KEY?.trim() || null;
  if (exaKey) {
    process.env.BOTROOM_EXA_API_KEY = exaKey;
  }

  process.env.BOTROOM_FIRECRAWL_URL =
    process.env.BOTROOM_FIRECRAWL_URL || 'https://firecrawl.example.com';

  const computerHome = join(directory, 'computer-home');
  const cloudProvider = options.enableComputer ? createLocalComputerProvider(computerHome) : null;
  const gateway = benchGatewayFromEnv();

  const baseRuntimeOptions = {
    keySecret: randomBytes(32).toString('hex'),
    prepareRequests: true,
    toolsOnDemand: true,
    ...(cloudProvider
      ? {
          cloudProvider,
          cloudConfig: {
            enabled: true,
            apiKey: 'bench-local-computer',
            budgetMinutes: 120,
            allowedBots: [],
          },
        }
      : {}),
    webSearch: tavilyKey
      ? {}
      : {
          fetch: async (input: string | URL | Request) => {
            const url = String(input);
            if (url.endsWith('/usage')) {
              return new Response(JSON.stringify({ ok: true }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
              });
            }
            return new Response('tavily unavailable in benchmark', { status: 503 });
          },
        },
  };
  const runtime = await createRuntime(
    join(directory, 'coordinator'),
    gateway
      ? {
          ...baseRuntimeOptions,
          models: gateway.models as Parameters<typeof createRuntime>[1] extends infer R
            ? R extends { models: infer M }
              ? M
              : never
            : never,
          modelChoices: [gateway.choice],
        }
      : baseRuntimeOptions,
  );

  if (!runtime.models.length) {
    await runtime.close();
    localServer.close();
    await rm(directory, { recursive: true, force: true });
    throw new Error('No subscription models loaded. Check ~/.pi/agent/auth.json.');
  }

  await runtime.webSearch.addKey(
    WORKSPACE_OWNER,
    'tavily',
    tavilyKey ?? 'tvly-bench-fallback-trigger',
  );

  const server = createHttpServer(runtime, { token: 'benchmark-local-owner' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const coordPort = (server.address() as AddressInfo).port;

  const worker = options.enableComputer
    ? null
    : await startWorkspaceWorker(runtime, coordPort, directory, workspace);
  const workerId = worker?.credentials?.workerId ?? null;

  return {
    directory,
    workspace,
    runtime,
    server,
    worker,
    workerId,
    localUrl,
    localServer,
    close: async () => {
      await Promise.resolve(cloudProvider?.close?.()).catch(() => {});
      await worker?.close().catch(() => {});
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      localServer.closeAllConnections();
      await new Promise((resolve) => localServer.close(resolve));
      await runtime.close().catch(() => {});
      await rm(directory, { recursive: true, force: true });
    },
  };
}

function previewText(value: unknown, limit = 260): string {
  const raw = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return raw.replace(/\s+/g, ' ').trim().slice(0, limit);
}

function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .filter(
      (part): part is { type: string; text: string } =>
        Boolean(part) &&
        typeof part === 'object' &&
        (part as { type?: unknown }).type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string',
    )
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join('\n');
}

function queryTable<Row>(
  runtime: Runtime,
  sql: string,
  ...params: (string | number | null)[]
): Row[] {
  try {
    return runtime.store.db.prepare(sql).all(...params) as Row[];
  } catch {
    return [];
  }
}

export async function runBotTurn(
  env: BenchmarkEnv,
  chatId: string,
  botId: string,
  prompt: string,
  timeoutMs = 150_000,
): Promise<RunTelemetry> {
  const started = Date.now();
  const timer = setTimeout(() => {
    void env.runtime.stop(chatId);
  }, timeoutMs);
  let status = 'unknown';
  try {
    const submitted = await env.runtime.submit(chatId, prompt, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    const settled = await Promise.race([
      submitted.wait(BACKGROUND_CONTEXT),
      new Promise<{ status: string }>((resolve) =>
        setTimeout(() => resolve({ status: 'timeout' }), timeoutMs + 10_000),
      ),
    ]);
    status = String(settled?.status ?? 'done');
    const deadline = started + timeoutMs;
    while (Date.now() < deadline) {
      const hasPendingCard =
        queryTable<{ n: number }>(
          env.runtime,
          `SELECT COUNT(*) AS n FROM policy_cards WHERE chatId = ? AND status = 'pending'`,
          chatId,
        )[0]?.n ?? 0;
      const hasPendingAsk =
        queryTable<{ n: number }>(
          env.runtime,
          `SELECT COUNT(*) AS n FROM ask_user_requests WHERE chatId = ? AND status = 'pending'`,
          chatId,
        )[0]?.n ?? 0;
      if (hasPendingCard > 0 || hasPendingAsk > 0) break;
      const activeRuns =
        queryTable<{ n: number }>(
          env.runtime,
          `SELECT COUNT(*) AS n FROM runs WHERE chatId = ? AND status IN ('running', 'queued')`,
          chatId,
        )[0]?.n ?? 0;
      const pendingFollowThrough =
        queryTable<{ n: number }>(
          env.runtime,
          `SELECT COUNT(*) AS n FROM run_follow_through WHERE chatId = ? AND status = 'pending'`,
          chatId,
        )[0]?.n ?? 0;
      if (activeRuns === 0 && pendingFollowThrough === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } catch (error) {
    status = `error:${error instanceof Error ? error.message : String(error)}`;
  } finally {
    clearTimeout(timer);
  }
  const durationMs = Date.now() - started;
  return collectTelemetry(env, chatId, botId, status, durationMs);
}

export async function collectTelemetry(
  env: BenchmarkEnv,
  chatId: string,
  botId: string,
  status: string,
  durationMs: number,
): Promise<RunTelemetry> {
  const view = await env.runtime.monitor(chatId);
  const bot = env.runtime.store.bot(botId);
  const childChats = queryTable<{ id: string }>(
    env.runtime,
    `SELECT id FROM chats WHERE parentId = ? OR rootId = ?`,
    chatId,
    chatId,
  ).map((row) => row.id);
  const threadIds = [chatId, ...childChats, ...(env.runtime.taskThreadsOf?.(chatId) ?? [])];
  const entries: Array<{ model?: unknown }> = [];
  for (const threadId of [...new Set(threadIds)]) {
    const threadView = threadId === chatId ? view : await env.runtime.monitor(threadId);
    entries.push(...((threadView.entries ?? []) as Array<{ model?: unknown }>));
  }
  const messages = entries.flatMap((entry) =>
    Array.isArray(entry.model) ? (entry.model as Record<string, unknown>[]) : [],
  );

  const assistantTexts: string[] = [];
  const toolCallsById = new Map<string, ToolCallTrace>();
  const toolCalls: ToolCallTrace[] = [];
  let stallNotices = 0;

  for (const msg of messages) {
    if (msg.role === 'assistant') {
      const text = extractMessageText(msg.content);
      if (text) assistantTexts.push(text);
      if (Array.isArray(msg.content)) {
        for (const part of msg.content as Record<string, unknown>[]) {
          if (part?.type === 'toolCall' && typeof part.name === 'string') {
            const trace: ToolCallTrace = {
              name: part.name,
              argsPreview: previewText(part.arguments, 220),
              isError: false,
              resultPreview: '',
            };
            toolCalls.push(trace);
            if (typeof part.id === 'string') toolCallsById.set(part.id, trace);
          }
        }
      }
    } else if (msg.role === 'toolResult') {
      const resText = extractMessageText(msg.content);
      if (
        resText.includes('made the same') ||
        resText.includes('handed_over') ||
        resText.includes('Botroom stopped this helper')
      ) {
        stallNotices += 1;
      }
      const id = typeof msg.toolCallId === 'string' ? msg.toolCallId : null;
      const existing = id ? toolCallsById.get(id) : undefined;
      const hasLinks = /"links"\s*:\s*\[/.test(resText);
      if (existing) {
        existing.isError = Boolean(msg.isError);
        existing.hasLinks = hasLinks;
        existing.resultPreview = previewText(resText, 260);
      } else {
        toolCalls.push({
          name: typeof msg.toolName === 'string' ? msg.toolName : 'unknown',
          argsPreview: '',
          isError: Boolean(msg.isError),
          hasLinks,
          resultPreview: previewText(resText, 260),
        });
      }
    }
  }

  const rawCards = queryTable<{
    id: string;
    payload: string;
    status: string;
  }>(
    env.runtime,
    `SELECT id, payload, status FROM policy_cards WHERE chatId = ? ORDER BY created ASC`,
    chatId,
  );
  const approvalCards = rawCards.map((row) => {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(row.payload) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    return {
      id: row.id,
      kind: String(parsed.kind ?? ''),
      title: String(parsed.title ?? parsed.summary ?? parsed.tool ?? ''),
      reason: String(parsed.reason ?? parsed.why ?? ''),
      status: row.status,
    };
  });

  const askUserRequests = queryTable<{ id: string; question: string; status: string }>(
    env.runtime,
    `SELECT id, COALESCE(question, '') AS question, status
     FROM conversation_requests WHERE chatId = ? ORDER BY created ASC`,
    chatId,
  );

  const rawIntent = queryTable<{ id: string; payload: string; status: string }>(
    env.runtime,
    `SELECT id, payload, status FROM intent_questions WHERE chatId = ? ORDER BY created ASC`,
    chatId,
  );
  const intentQuestions = rawIntent.map((row) => {
    let question = '';
    try {
      const parsed = JSON.parse(row.payload) as { question?: string };
      question = String(parsed.question ?? '');
    } catch {
      question = '';
    }
    return { id: row.id, question, status: row.status };
  });

  const rawPages = queryTable<{
    id: string;
    title: string;
    currentVersion: number;
    files: string | null;
  }>(
    env.runtime,
    `SELECT p.id, p.title, p.currentVersion, v.files
     FROM pages p
     LEFT JOIN page_versions v ON v.pageId = p.id AND v.version = p.currentVersion
     WHERE p.botId = ? AND p.removed IS NULL
     ORDER BY p.created ASC`,
    botId,
  );
  const pagesCreated: { id: string; title: string; markdown: string }[] = [];
  for (const row of rawPages) {
    let markdown = '';
    if (row.files) {
      try {
        const parsed = JSON.parse(row.files) as unknown;
        const fileList = Array.isArray(parsed)
          ? parsed
              .map((item) =>
                typeof item === 'string'
                  ? item
                  : item &&
                      typeof item === 'object' &&
                      typeof (item as { path?: unknown }).path === 'string'
                    ? (item as { path: string }).path
                    : null,
              )
              .filter((p): p is string => Boolean(p))
          : [];
        const parts: string[] = [];
        for (const filePath of fileList) {
          const loaded = await env.runtime.pages
            .readFile(row.id, row.currentVersion, filePath)
            .catch(() => null);
          if (loaded?.bytes) parts.push(Buffer.from(loaded.bytes).toString('utf8'));
        }
        markdown = parts.join('\n') || row.files;
      } catch {
        markdown = row.files;
      }
    }
    pagesCreated.push({ id: row.id, title: row.title, markdown });
  }

  const jobs = env.runtime.execution
    .jobs(chatId)
    .map(
      (job: { id: string; input: { kind: string }; status: string; reason?: string | null }) => ({
        id: job.id,
        kind: job.input.kind,
        status: job.status,
        reason: job.reason ?? null,
      }),
    );

  let thinkingLevel = 'unknown';
  try {
    const piDb = new DatabaseSync(join(env.directory, 'coordinator', 'pi.sqlite'), {
      readOnly: true,
    });
    try {
      const cols = (
        piDb.prepare('PRAGMA table_info(conversations)').all() as { name: string }[]
      ).map((c) => c.name);
      const specCol = cols.find(
        (c) =>
          c.includes('spec') ||
          c.includes('agent') ||
          c.includes('config') ||
          c.includes('thinking'),
      );
      if (specCol) {
        const row = piDb
          .prepare(`SELECT "${specCol}" AS val FROM conversations WHERE id = ?`)
          .get(chatId) as { val?: string } | undefined;
        if (row?.val) {
          if (row.val.startsWith('{')) {
            const parsed = JSON.parse(row.val) as {
              thinkingLevel?: string;
              agent?: { thinkingLevel?: string };
            };
            thinkingLevel = parsed.thinkingLevel ?? parsed.agent?.thinkingLevel ?? 'unknown';
          } else {
            thinkingLevel = row.val;
          }
        }
      }
    } finally {
      piDb.close();
    }
  } catch {
    thinkingLevel = 'unknown';
  }

  const mainEntries = (view.entries ?? []) as PiEntry[];
  const slicePrefix =
    /Botroom slice \d+ of the person's request \(automatic continuation, not a new request\)/;
  let turnStart = -1;
  for (let i = 0; i < mainEntries.length; i++) {
    const entry = mainEntries[i]!;
    const userMsg = (entry.model ?? []).find((m) => m?.role === 'user');
    if (userMsg && !slicePrefix.test(extractMessageText(userMsg.content))) turnStart = i;
  }
  const currentTurnEntries = turnStart >= 0 ? mainEntries.slice(turnStart + 1) : mainEntries;
  const selectedReply = selectTurnReply(currentTurnEntries, new Map())?.text ?? '';

  return {
    chatId,
    botId,
    model: bot.model,
    provider: bot.provider,
    thinkingLevel,
    status,
    durationMs,
    reply: selectedReply || assistantTexts[assistantTexts.length - 1] || '',
    allAssistantText: assistantTexts.join('\n\n'),
    toolCalls,
    approvalCards,
    askUserRequests,
    intentQuestions,
    pagesCreated,
    jobs,
    stallNotices,
    promptBytesEstimate: 0,
  };
}
