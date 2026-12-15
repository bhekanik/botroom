#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { SQLInputValue } from 'node:sqlite';
import type { AssistantMessage, Model, Api } from '@earendil-works/pi-ai';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';
import type { createRuntime as currentRuntime } from '../../server/runtime/index.ts';

type TrustSwitch = {
  setTrustEnabled(input: { enabled: boolean; expectedRevision: number }): void;
  trustRevision(): number;
  trustEnabled(): boolean;
};
type TreeRuntime = Awaited<ReturnType<typeof currentRuntime>> & { store: TrustSwitch };

type PhaseResult = {
  phase: string;
  tree: string;
  head?: string;
  error?: string;
  state?: Record<string, unknown>;
} & Record<string, unknown>;

const KEY_SECRET = 's26-dry-run-key-secret-that-is-long-enough';
const READ_HOST = 'api.example.com',
  ALL_BOT_HOST = 'status.example.com',
  NEW_HOST = 'new.example.com';
const QUEUED_COMMAND = `curl -q --noproxy '*' https://${READ_HOST}/v1/status`;
const WAITING_COMMAND = `curl https://${NEW_HOST}/v1/items`;

async function child(phase: string, tree: string, dir: string) {
  const load = (path: string): Promise<unknown> => import(pathToFileURL(join(tree, path)).href);
  const { createRuntime } = (await load('server/runtime/compose.ts')) as {
    createRuntime: (...args: Parameters<typeof currentRuntime>) => Promise<TreeRuntime>;
  };
  const { createModels } = (await import(
    pathToFileURL(join(tree, 'node_modules/@earendil-works/pi-ai/dist/models.js')).href
  )) as typeof import('@earendil-works/pi-ai/models');
  const { openaiProvider } = (await import(
    pathToFileURL(join(tree, 'node_modules/@earendil-works/pi-ai/dist/providers/openai.js')).href
  )) as typeof import('@earendil-works/pi-ai/providers/openai');
  const { createAssistantMessageEventStream } = (await import(
    pathToFileURL(join(tree, 'node_modules/@earendil-works/pi-ai/dist/utils/event-stream.js')).href
  )) as typeof import('@earendil-works/pi-ai/utils/event-stream');
  const { BACKGROUND_CONTEXT } = (await import(
    pathToFileURL(join(tree, 'node_modules/@earendil-works/chord/dist/context/index.js')).href
  )) as typeof import('@earendil-works/chord/context');
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model: Model<Api>) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Done.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  const rt = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: KEY_SECRET,
    recapGenerate: async () => 'S26',
  } as unknown as Parameters<typeof currentRuntime>[1]);
  const db = rt.store.db;
  const one = <Row>(sql: string, ...args: SQLInputValue[]) =>
    db.prepare(sql).get(...args) as Row | undefined;
  const all = <Row>(sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
  const has = (table: string) =>
    !!one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", table);
  const state = () => ({
    trustEnabled: one('SELECT enabled, revision FROM trust_settings WHERE id=1') ?? null,
    cutoverAudit: all<{ payload: string }>(
      "SELECT payload FROM policy_audit WHERE event='trust_cutover'",
    ).map((row) => JSON.parse(row.payload) as unknown),
    hostRules: all<{ rule: string }>('SELECT rule FROM policy_rules')
      .map((row) => JSON.parse(row.rule) as { botId?: string; account?: string; hosts?: string[] })
      .filter((rule) => rule.hosts)
      .map((rule) => ({
        botId: rule.botId ?? null,
        account: rule.account ?? null,
        hosts: rule.hosts,
      })),
    capabilities: has('capabilities')
      ? all<{ scope: string; expiresAt: number | null; createdAt: number }>(
          'SELECT botId, account, sink, scope, dataClass, expiresAt, revokedAt, createdAt FROM capabilities ORDER BY botId',
        ).map((row) => ({
          ...row,
          scope: JSON.parse(row.scope) as unknown,
          expiresInDays:
            row.expiresAt === null
              ? null
              : Math.round((row.expiresAt - row.createdAt) / 86_400_000),
        }))
      : null,
    runUntrusted: all<{ rootRunId: string }>('SELECT rootRunId FROM run_untrusted').map(
      (row) => row.rootRunId,
    ),
    runLabels: has('run_labels')
      ? all('SELECT rootRunId, integrity, confidentiality, sources FROM run_labels')
      : null,
    jobs: all<{ labels: string | null }>(
      "SELECT id, status, reason, json_extract(input,'$.command') AS command, untrusted, labels, capabilityId FROM execution_jobs ORDER BY created",
    ).map((row) => ({ ...row, labels: row.labels ?? null })),
    cards: all(
      "SELECT id, status, json_extract(payload,'$.jobId') AS jobId FROM policy_cards ORDER BY created",
    ),
  });
  const out: PhaseResult = {
    phase,
    tree,
    head: spawnSync('git', ['-C', tree, 'rev-parse', '--short=8', 'HEAD'], {
      encoding: 'utf8',
    }).stdout.trim(),
  };
  try {
    if (phase === 'seed') {
      rt.store.setTrustEnabled({ enabled: false, expectedRevision: rt.store.trustRevision() });
      const reader = rt.createBot({ name: 'Reader' }),
        other = rt.createBot({ name: 'Other' });
      const save = (rule: Record<string, unknown>) =>
        rt.policy.save({ rule, expectedRevision: rt.policy.revision });
      save({
        scope: 'bot',
        botId: reader.id,
        action: 'computer_run',
        decision: 'allow',
        account: 'owner',
        hosts: [READ_HOST],
        methods: ['GET', 'HEAD'],
      });
      save({
        scope: 'global',
        action: 'computer_run',
        decision: 'allow',
        account: 'owner',
        hosts: [ALL_BOT_HOST],
        methods: ['GET', 'HEAD'],
      });
      save({
        scope: 'bot',
        botId: other.id,
        action: 'computer_run',
        decision: 'allow',
        program: 'ls',
      });
      const chat = await rt.createChat(reader.id);
      await (
        await rt.submit(chat.id, 'Hello', randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        })
      ).wait(BACKGROUND_CONTEXT);
      const root = rt.store.latestRun(chat.id)!.rootRunId;
      rt.store.markUntrusted(root);
      out.legacyRootRunId = root;
      const { code } = rt.execution.createEnrollment({
        capabilities: ['exec:general'],
        botIds: ['*'],
        access: 'full',
        account: 'owner',
      });
      const worker = rt.execution.enroll({ code, name: 'Alpha Mac' });
      const submit = (command: string, requestId: string) =>
        rt.execution.submit(
          {
            kind: 'shell',
            workerId: worker.workerId,
            command,
            intent: 'S26 dry run',
            timeoutMs: 120_000,
          },
          {
            botId: reader.id,
            chatId: chat.id,
            requestId,
            authorizingBotIds: [reader.id],
            account: 'owner',
            deadline: Date.now() + 60 * 60_000,
          },
        );
      out.queued = submit(QUEUED_COMMAND, 'computer-run-s26-queued').id;
      out.waiting = submit(WAITING_COMMAND, 'computer-run-s26-waiting').id;
      out.trustEnabledBySeedCode = rt.store.trustEnabled();
    }
    if (phase === 'cutover' || phase === 'older' || phase === 'restart') {
      out.trustEnabledByCode =
        typeof rt.store.trustEnabled === 'function'
          ? rt.store.trustEnabled()
          : 'no switch in this release';
      const bots = rt.store.bots();
      out.capabilitiesRead = bots.map((bot) => ({
        bot: bot.name,
        read: rt.policy
          .capabilitiesFor('owner', bot.id)
          .map(
            (row) =>
              `${row.sink} ${row.scope.hosts?.join(',')} botId=${row.botId === '*' ? '*' : bot.name}`,
          ),
      }));
      out.requestLabels =
        typeof rt.store.requestLabels === 'function'
          ? rt.store.requestLabels(
              all<{ rootRunId: string }>('SELECT rootRunId FROM run_untrusted')[0]?.rootRunId,
            )
          : 'no requestLabels in this release';
    }
    if (phase === 'dispatch' || phase === 'older') {
      out.authorizeJob = all<{ id: string }>(
        "SELECT id FROM execution_jobs WHERE status NOT IN ('completed','failed','cancelled','needs_review')",
      )
        .map(({ id }) => rt.execution.job(id)!)
        .map((job) => {
          const answer = rt.policy.authorizeJob(job);
          return {
            command: job.input.command,
            decision: answer.decision,
            reason: answer.reason ?? null,
          };
        });
      const worker = rt.execution.workers().find((row) => row.name === 'Alpha Mac')!;
      const socket = new (class extends EventEmitter {
        declare readyState: number;
        declare send: (json: string) => void;
        constructor() {
          super();
          this.readyState = 1;
        }
        close() {
          this.readyState = 3;
          this.emit('close');
        }
      })();
      const sent: unknown[] = [];
      socket.send = (json: string) => {
        const frame = JSON.parse(json);
        if (frame.type !== 'execute') return;
        sent.push(frame.job.input?.command ?? frame.job.command);
        queueMicrotask(() =>
          rt.execution.receive(worker.id, {
            type: 'complete',
            jobId: frame.job.id,
            generation: frame.generation,
            status: 'completed',
            result: { output: 'ok', exitCode: 0 },
          } as unknown as WorkerMessage),
        );
      };
      rt.execution.attach(worker.id, socket as WorkerSocket);
      rt.execution.receive(worker.id, {
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: ['exec:general'],
          platform: 'darwin',
          resources: { freeMemory: 100 },
        },
      } as unknown as WorkerMessage);
      const until = Date.now() + 5000;
      while (
        Date.now() < until &&
        all(
          "SELECT 1 FROM execution_jobs WHERE status IN ('queued','waiting_worker','dispatched','running','cancelling')",
        ).length
      )
        await new Promise((r) => setTimeout(r, 50));
      out.sentToComputer = sent;
    }
    out.state = state();
  } catch (error) {
    out.error = String((error as Error)?.stack ?? error);
  } finally {
    await rt.close();
  }
  process.stdout.write(JSON.stringify(out));
}

function run(phase: string, tree: string, dir: string): PhaseResult {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(import.meta.url), '--child', phase, tree, dir],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const last = result.stdout.trim().split('\n').at(-1);
  let parsed: PhaseResult;
  try {
    parsed = JSON.parse(last!) as PhaseResult;
  } catch {
    parsed = { phase, tree, error: `exit ${result.status}\n${result.stderr.slice(-4000)}` };
  }
  return parsed;
}

function print(title: string, result: PhaseResult) {
  console.log(`\n## ${title}: ${result.phase} on ${result.head ?? '?'} (${result.tree})`);
  if (result.error) {
    console.log(`ERROR\n${result.error}`);
    return;
  }
  const { state, ...rest } = result;
  for (const [key, value] of Object.entries(rest))
    if (!['phase', 'tree', 'head'].includes(key)) console.log(`${key}: ${JSON.stringify(value)}`);
  for (const [key, value] of Object.entries(state ?? {}))
    console.log(`${key}: ${JSON.stringify(value)}`);
}

function main(argv: string[]) {
  const value = (flag: string) =>
    argv.flatMap((arg, i) => (arg === flag ? [resolve(argv[i + 1]!)] : []));
  const [seedTree] = value('--seed'),
    [currentTree] = value('--current'),
    olderTrees = value('--older');
  if (!seedTree || !currentTree || !olderTrees.length)
    throw new Error('Usage: --seed <tree> --current <tree> --older <tree> [--older <tree>]');
  const base = mkdtempSync(join(tmpdir(), 'botroom-s26-'));
  const migrated = join(base, 'data');
  try {
    console.log(`# S26 cutover dry run, ${new Date().toISOString()}, Node ${process.version}`);
    const seed = run('seed', seedTree, migrated);
    print('1', seed);
    if (seed.error) process.exitCode = 1;
    const cutover = run('cutover', currentTree, migrated);
    print('2', cutover);
    const copies = olderTrees.map((tree, i) => {
      const copy = join(base, `older-${i}`);
      cpSync(migrated, copy, { recursive: true });
      return { tree, copy };
    });
    print('3', run('dispatch', currentTree, migrated));
    copies.forEach(({ tree, copy }, i) => {
      print(`4.${i + 1}`, run('older', tree, copy));
      print(`4.${i + 1} then`, run('restart', currentTree, copy));
    });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

if (process.argv[2] === '--child') {
  const [, , , phase, tree, dir] = process.argv;
  child(phase!, tree!, dir!).catch((error) => {
    process.stdout.write(JSON.stringify({ phase, tree, error: String(error?.stack ?? error) }));
    process.exitCode = 1;
  });
} else {
  main(process.argv.slice(2));
}
