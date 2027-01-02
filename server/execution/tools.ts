import type { Type as TypeBuilder, Static, TSchema } from 'typebox';
import type { Execution } from './execution.ts';
import { jobForModel } from './job-records.ts';
import type { Job, JobSubmission } from './job-records.ts';
import { withWaitingNotice } from './waiting-notice.ts';
import { workerForDiscovery } from './worker-skill-discovery.ts';
import type { RunLabels } from '../store/index.ts';
import {
  localHelpCommand,
  commandLoginHost,
  hasSavedLogin,
  signInHelp,
} from '../computers/index.ts';
import type { SavedLogins } from '../computers/index.ts';
import type { T3CodeCall, T3CodeToolArgs } from '../tools/index.ts';

type ToolChat = { id: string; lineage: string[] };
type ToolBot = { id: string };
type ActiveRun = { id: string; rootRunId: string; deadline?: number } | null | undefined;
type ToolCapture = { run: { id: string; rootRunId: string }; stopEpoch: number };
type ToolHandler<Args> = (
  args: Args,
  api: { taskId: string },
  context: unknown,
  chat: ToolChat,
  bot: ToolBot,
  capture: ToolCapture,
) => unknown;
type DefineTool<Tool> = <Schema extends TSchema>(
  name: string,
  description: string,
  parameters: Schema,
  run: ToolHandler<Static<Schema>>,
  replaySafe?: boolean,
) => Tool;
type ExecutionToolDeps = {
  execution: Pick<Execution, 'workers' | 'submit' | 'wait' | 'job'>;
  accountOf(chat: ToolChat): string;
  vault: SavedLogins | null;
  store: {
    run(chatId: string): ActiveRun;
    markLabels?(rootRunId: string, labels: RunLabels): unknown;
  };
  privateWorkerSkillAudience?(chatId: string, account: string): boolean;
  trustOfRoot(
    rootRunId: string | undefined,
  ): Pick<JobSubmission, 'untrusted' | 'unattended' | 'labels' | 'workItem'>;
  mail: {
    indexedJob(
      account: string,
      job: Job | null | undefined,
      context: { botIds: string[]; chatId: string; taskId: string; active(): boolean },
    ): unknown;
  };
  stopEpochs: { get(chatId: string): number | undefined };
  continuations: { watch(job: Job, run: ActiveRun): void; defer(job: Job): void };
  t3Code?: { run(args: T3CodeToolArgs, call: T3CodeCall): Promise<unknown> };
};

function settled(job: Job | null | undefined): Job {
  if (!job)
    throw new Error(
      'This job’s record was deleted while it ran, because its conversation was reset or erased. It has no result.',
    );
  return job;
}

export function executionTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: DefineTool<Tool>;
  Type: typeof TypeBuilder;
  deps: ExecutionToolDeps;
}) {
  const { execution, accountOf, store, trustOfRoot, mail, stopEpochs } = deps;
  return {
    jobs: [
      tool(
        'computer_inventory',
        'Discover paired CLI computers, approved capabilities and workspaces. skillDiscovery reports optional local skill names, descriptions, exact paths and existing routes on eligible computers. A skill grants nothing. not_reported means the worker did not report support, not that no skills exist. Read guidance with an existing authorized route, or ask native_agent to use relevant local guidance under ordinary policy. Do not import it automatically, run hooks/plugins/MCP or execute it on the coordinator. This does not list your own bot computer: use cloud_acquire for that. No credentials are returned.',
        Type.Object({}),
        (_args, _api, _ctx, chat, bot, capture) => {
          const principals = [...chat.lineage, bot.id];
          const account = accountOf(chat);
          const privateChat =
            deps.privateWorkerSkillAudience?.(chat.id, account) === true &&
            !!store.markLabels &&
            !!capture?.run;
          const workers = execution
            .workers({ includeLocalSkills: true })
            .filter(
              (w) =>
                w.account === account &&
                principals.every(
                  (id) =>
                    w.botIds.includes('*') ||
                    w.botIds.includes(id) ||
                    w.fileGrants.some((grant) => grant.botId === id),
                ),
            )
            .map((w) => workerForDiscovery(w, principals, privateChat));
          for (const worker of workers)
            if (
              worker.skillDiscovery.status === 'reported' &&
              worker.skillDiscovery.skills.length
            ) {
              store.markLabels!(capture.run.rootRunId, {
                integrity: 'untrusted',
                confidentiality: 'private',
                sources: [
                  { kind: 'computer', id: worker.id, name: 'Local skill metadata', at: Date.now() },
                ],
              });
            }
          return workers;
        },
        true,
      ),
      tool(
        'computer_run',
        "Run one shell command on a full-access computer as the user's own account, with their PATH and installed tools. Pass workspaceId (from computer_inventory workspaces) to run inside a named workspace, or cwd for an absolute or ~/ folder. Always include intent: one short plain sentence describing what the command does. Use workspace_file when computer_inventory advertises file:read or file:list, or run plain commands such as cat, ls, git, or python3 -c '...' directly on full-access computers; avoid shell heredocs (<<) or here-strings (<<<), which trigger manual review. Choose a computer that computer_inventory shows online. Before you say work has started, check that the program exists there and can do that exact action (command -v, --help). Set waitIfOffline only when the work needs that one computer and can wait for it.",
        Type.Object(
          {
            computer: Type.String({ minLength: 1, maxLength: 160 }),
            command: Type.String({ minLength: 1, maxLength: 16000 }),
            intent: Type.String({ minLength: 1, maxLength: 200 }),
            workspaceId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
            cwd: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
            timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 600000 })),
            dependsOn: Type.Optional(Type.Array(Type.String(), { maxItems: 8 })),
            waitIfOffline: Type.Optional(Type.Boolean()),
          },
          { additionalProperties: false },
        ),
        async (args, api, _ctx, chat, bot, capture) => {
          const principals = [...chat.lineage, bot.id];
          const wanted = args.computer.trim().toLowerCase();
          const visible = execution
            .workers()
            .filter(
              (w) =>
                !w.revoked &&
                w.account === accountOf(chat) &&
                principals.every((id) => w.botIds.includes('*') || w.botIds.includes(id)),
            );
          const matches = visible.filter(
            (w) => w.id === args.computer || w.name.trim().toLowerCase() === wanted,
          );
          if (!matches.length)
            throw new Error(
              `No computer named “${args.computer}” is available to this bot. Available: ${visible.map((w) => w.name).join(', ') || 'none'}.`,
            );
          if (matches.length > 1)
            throw new Error(
              `More than one computer is named “${args.computer}”; use its ID from computer_inventory.`,
            );
          const worker = matches[0]!;
          if (worker.access === 'off')
            throw new Error(
              `General execution is off for ${worker.name}. Only the owner can change it, in Settings → Computers.`,
            );
          if (!worker.inventory.capabilities?.includes('exec:general'))
            throw new Error(
              `${worker.name} hasn’t turned on general execution in its own config, so it can’t run shell commands yet.`,
            );
          const { computer: _computer, waitIfOffline, ...rest } = args;
          if (!worker.online && waitIfOffline !== true) {
            const online = visible.filter(
              (w) =>
                w.online &&
                w.access !== 'off' &&
                w.inventory.capabilities?.includes('exec:general'),
            );
            throw new Error(
              `${worker.name} is offline, so nothing was started. ${
                online.length
                  ? `Online now: ${online.map((w) => w.name).join(', ')}. Use one of these if it can do the work.`
                  : 'No other computer that can run commands is online.'
              } Set waitIfOffline: true only if the work needs ${worker.name} and can wait.`,
            );
          }
          const job = execution.submit(
            {
              ...rest,
              command: localHelpCommand(rest.command),
              kind: 'shell',
              workerId: worker.id,
            },
            {
              botId: bot.id,
              chatId: chat.id,
              requestId: `computer-run-${api.taskId}`,
              authorizingBotIds: principals,
              deadline: store.run(chat.id)?.deadline,
              account: accountOf(chat),
              ...trustOfRoot(capture?.run?.rootRunId),
            },
          );
          deps.continuations.watch(job, store.run(chat.id));
          const result = settled(await execution.wait(job.id));
          deps.continuations.defer(result);
          const loginHost = commandLoginHost(
            args.command,
            result.result && 'output' in result.result ? result.result.output : null,
          );
          const help =
            loginHost &&
            deps.vault &&
            !hasSavedLogin(deps.vault, accountOf(chat), bot.id, loginHost)
              ? signInHelp(loginHost)
              : null;
          return withWaitingNotice({ ...jobForModel(result), ...help });
        },
        true,
      ),
      tool(
        'worker_command',
        "Run an owner-configured command on an eligible paired computer. Supply a command name that appears as tool:<name> in computer_inventory (never one you assume exists), argv strings and a configured workspace ID. No arbitrary executable paths. A waiting result is not completion, so do not resend or rephrase it and do not reply just to say you are waiting; use job_status only when you need this same job's state.",
        Type.Object({
          command: Type.String({ minLength: 1, maxLength: 160 }),
          args: Type.Array(Type.String({ maxLength: 8000 }), { maxItems: 100 }),
          workspaceId: Type.String({ minLength: 1, maxLength: 160 }),
          workerId: Type.Optional(Type.String()),
          requiresAuth: Type.Optional(Type.Boolean()),
          dependsOn: Type.Optional(Type.Array(Type.String(), { maxItems: 8 })),
        }),
        async (args, api, _ctx, chat, bot, capture) => {
          const job = execution.submit(
            { ...args, kind: 'command' },
            {
              botId: bot.id,
              chatId: chat.id,
              requestId: `command-${api.taskId}`,
              authorizingBotIds: [...chat.lineage, bot.id],
              deadline: store.run(chat.id)?.deadline,
              account: accountOf(chat),
              ...trustOfRoot(capture?.run?.rootRunId),
            },
          );
          deps.continuations.watch(job, store.run(chat.id));
          const result = settled(await execution.wait(job.id));
          deps.continuations.defer(result);
          return withWaitingNotice(jobForModel(result));
        },
        true,
      ),
      tool(
        'native_agent',
        'Ask installed Codex or Claude Code to work using its subscription. Native context remains on its owning computer. If an owner-enabled permission request suspends this task, continue independent authorized work, not dependent steps or polling, and do not reply just to say you are waiting. Its settled result will be delivered automatically. Other permissions deny safely.',
        Type.Object({
          engine: Type.Union([Type.Literal('codex'), Type.Literal('claude')]),
          prompt: Type.String({ minLength: 1, maxLength: 24000 }),
          workspaceId: Type.String({ minLength: 1, maxLength: 160 }),
          workerId: Type.Optional(Type.String()),
          model: Type.Optional(Type.String({ maxLength: 120 })),
          dependsOn: Type.Optional(Type.Array(Type.String(), { maxItems: 8 })),
        }),
        async (args, api, _ctx, chat, bot, capture) => {
          const job = execution.submit(
            { ...args, kind: 'agent' },
            {
              botId: bot.id,
              chatId: chat.id,
              requestId: `agent-${api.taskId}`,
              authorizingBotIds: [...chat.lineage, bot.id],
              deadline: store.run(chat.id)?.deadline,
              account: accountOf(chat),
              ...trustOfRoot(capture?.run?.rootRunId),
            },
          );
          deps.continuations.watch(job, store.run(chat.id));
          const result = settled(await execution.wait(job.id));
          deps.continuations.defer(result);
          return withWaitingNotice(jobForModel(result));
        },
        true,
      ),
      ...(deps.t3Code
        ? [
            tool(
              't3_thread',
              'Start, message, inspect, or list T3 Code threads on a paired computer advertising tool:t3_code. Use action "start" with project (path such as ~/code/my-project or T3 project ID), prompt, and optional provider (for example "codex", "claude"), model (for example "gpt-5" or "claude-sonnet"), options (such as ["reasoningEffort=high"]), worktree (base branch like "origin/main" so T3 Code works in a fresh git worktree), branch, and title. Starting or sending returns the thread ID and clickable T3 Code link right away and automatically watches the thread in the background to notify this chat when it finishes or needs input (set watch: false to skip watching). Use "show" to inspect current state and latest messages, "send" for follow-up turns on an existing thread, and "list" to find recent threads for a project.',
              Type.Object(
                {
                  action: Type.Union([
                    Type.Literal('start'),
                    Type.Literal('send'),
                    Type.Literal('show'),
                    Type.Literal('list'),
                  ]),
                  computer: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
                  project: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 })),
                  threadId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                  prompt: Type.Optional(Type.String({ minLength: 1, maxLength: 24000 })),
                  provider: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
                  model: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
                  options: Type.Optional(
                    Type.Array(Type.String({ minLength: 3, maxLength: 200 }), { maxItems: 16 }),
                  ),
                  worktree: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                  branch: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                  title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                  generateTitle: Type.Optional(Type.Boolean()),
                  messages: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
                  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
                  watch: Type.Optional(Type.Boolean()),
                },
                { additionalProperties: false },
              ),
              (args, api, _ctx, chat, bot, capture) =>
                deps.t3Code!.run(args, {
                  chat,
                  bot,
                  account: accountOf(chat),
                  taskId: api.taskId,
                  run: capture.run,
                }),
              true,
            ),
          ]
        : []),
      tool(
        'job_status',
        'Check a previously submitted worker/native job in this chat. Includes bounded real output and placement/wait reasons.',
        Type.Object({ jobId: Type.String() }),
        async (args, api, _ctx, chat, bot, capture) => {
          const job = execution.job(args.jobId);
          if (!job || job.chatId !== chat.id || job.botId !== bot.id)
            throw new Error('Job is not in this bot conversation.');
          const done = await execution.wait(job.id, 5000);
          if (job.input.kind === 'connector' && job.input.operation === 'mail_search')
            return mail.indexedJob(accountOf(chat), done, {
              botIds: [...chat.lineage, bot.id],
              chatId: chat.id,
              taskId: api.taskId,
              active: () =>
                (stopEpochs.get(chat.id) ?? 0) === capture.stopEpoch &&
                store.run(chat.id)?.id === capture.run.id,
            });
          return withWaitingNotice(jobForModel(done));
        },
        true,
      ),
      tool(
        'workspace_file',
        'Read, list or write an owner-authorized worker workspace file, at most 256 KiB. Paths are relative to a configured workspace ID. Requires file:read, file:list, or file:write in computer_inventory; if a full-access computer lacks file:read, use computer_run instead. Read files become immutable downloadable artifacts outside the computer. Do not read credential files.',
        Type.Object({
          action: Type.Union(['read', 'write', 'list'].map((value) => Type.Literal(value))),
          workspaceId: Type.String(),
          path: Type.String(),
          data: Type.Optional(Type.String({ maxLength: 350000 })),
          workerId: Type.Optional(Type.String()),
          dependsOn: Type.Optional(Type.Array(Type.String(), { maxItems: 8 })),
        }),
        async (args, api, _ctx, chat, bot, capture) => {
          const job = execution.submit(
            { ...args, kind: 'file' },
            {
              botId: bot.id,
              chatId: chat.id,
              requestId: `file-${api.taskId}`,
              authorizingBotIds: [...chat.lineage, bot.id],
              deadline: store.run(chat.id)?.deadline,
              account: accountOf(chat),
              ...trustOfRoot(capture?.run?.rootRunId),
            },
          );
          deps.continuations.watch(job, store.run(chat.id));
          const result = settled(await execution.wait(job.id));
          deps.continuations.defer(result);
          return withWaitingNotice(jobForModel(result));
        },
        true,
      ),
    ],
  };
}
