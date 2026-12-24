import type { Type as TypeBuilder, Static, TSchema } from 'typebox';
import type { Context } from '@earendil-works/chord/context';
import { CODE_MODE_LIMITS, runCodeMode } from './code-mode-runner.ts';
import { asRecord, createInnerTools, innerApi } from './code-mode-inner-tools.ts';
import type { InnerToolApi, InnerToolChat, InnerToolDeps } from './code-mode-inner-tools.ts';
import type { RoutineScriptStore } from './code-mode-store.ts';
import { normalizeLabel } from '../trust/index.ts';
import type { Confidentiality } from '../trust/index.ts';
import type { RunLabels } from '../store/index.ts';

type ToolChat = InnerToolChat;
type ToolBot = { id: string };
type ToolApi = InnerToolApi;
type ToolCapture = {
  run: { id: string; rootRunId: string; chatId: string; deadline: number };
  taskId: string;
};
type ToolHandler<Args> = (
  args: Args,
  api: ToolApi,
  context: Context,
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

export type LiveScriptRun = {
  name: string;
  status: 'running' | 'waiting';
  startedAt: number;
  wakeAt: number | null;
  waitingFor: string[];
};
export type ScriptSignal = {
  botId: string;
  account: string;
  name: string;
  event: string;
  data: unknown;
  labels: RunLabels | null;
};
export type CodeModeToolDeps = InnerToolDeps & {
  routineScripts: RoutineScriptStore;
  accountOf(chat: ToolChat): string;
  humanTurn(chat: ToolChat): unknown;
  trustOfRoot(rootRunId: string | null | undefined): {
    untrusted: unknown;
    unattended: boolean;
    labels: RunLabels | null;
  };
  markLabels(
    rootRunId: string,
    labels: { integrity: 'untrusted'; confidentiality: Confidentiality },
  ): unknown;
  scriptRuns: {
    live(botId: string, account: string): LiveScriptRun[];
    signal(signal: ScriptSignal): boolean;
  };
};

export function codeModeTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: DefineTool<Tool>;
  Type: typeof TypeBuilder;
  deps: CodeModeToolDeps;
}) {
  const { routineScripts, scriptRuns, accountOf, humanTurn, trustOfRoot } = deps;
  const innerTools = createInnerTools(deps);

  function taintFromState(rootRunId: string, script: { id: string; state: unknown }): void {
    const confidentiality = script.state === null ? null : routineScripts.stateTaint(script.id);
    if (confidentiality) deps.markLabels(rootRunId, { integrity: 'untrusted', confidentiality });
  }
  function taintOfRun(rootRunId: string): Confidentiality | null {
    const trust = trustOfRoot(rootRunId);
    return trust.untrusted ? normalizeLabel(trust.labels).confidentiality : null;
  }

  function assertCanMutateScripts(chat: ToolChat, rootRunId: string): void {
    const trust = trustOfRoot(rootRunId);
    if (trust.unattended && Boolean(trust.untrusted) && !humanTurn(chat)) {
      throw new Error(
        'Cannot save or delete routine scripts after reading untrusted outside data during an unattended run. Run existing scripts or complete the task with direct tools instead.',
      );
    }
  }

  return [
    tool(
      'code_mode',
      'Run or manage repeatable JavaScript routine scripts in an isolated sandbox with programmatic access to read and compute tools via `await tools.<toolName>(args)` (or `await tools.call(name, args)`). Use action "run" with `code` for one-shot multi-step fetch/filter/join/compute work, or with `name` to execute a saved routine script with its persisted `state` cursor. Use action "save" to crystallize fixed deterministic routine steps into a reusable script for future runs and schedules (return `{ ...data, nextState }` to persist a cursor across runs). Use "list" to inspect saved scripts, "get" to read/repair one, "delete" to remove one, "tools" to inspect callable tools and parameter shapes, and "signal" (name, event, data) to answer a scheduled run that waits for an event. To run a saved script on a schedule without a turn of yours, pass `script` to propose_schedule: there it can also `await sleep(ms)`, `await sleepUntil(time)` and `await waitForEvent(name, { timeoutMs })` across restarts, and it starts your turn only when it returns `wake` or fails. Write, send, approval, and interactive tools stay direct-only: compute and return a structured plan from code_mode, then invoke write tools directly. Scripts fail loud on unexpected shapes instead of swallowing errors.',
      Type.Object(
        {
          action: Type.Union([
            Type.Literal('run'),
            Type.Literal('save'),
            Type.Literal('list'),
            Type.Literal('get'),
            Type.Literal('delete'),
            Type.Literal('tools'),
            Type.Literal('signal'),
          ]),
          name: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 64,
              description: 'Slug for a saved routine script (lowercase letters, digits, -, _).',
            }),
          ),
          description: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 500,
              description: 'Concise trigger and summary of what fixed steps this script runs.',
            }),
          ),
          code: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 65536,
              description:
                'Async JavaScript function body. Globals: `input`, `state`, `tools`, `log`, `sleep`, `sleepUntil`, `waitForEvent`. Return a JSON-serializable object (include `nextState` to update saved state, and `wake: "why"` when a scheduled run needs your turn). Action "run" skips waits, so a test returns at once.',
            }),
          ),
          input: Type.Optional(
            Type.Record(Type.String(), Type.Unknown(), {
              description: 'JSON input object exposed as `input` inside the script.',
            }),
          ),
          inputExample: Type.Optional(
            Type.Record(Type.String(), Type.Unknown(), {
              description: 'Example input object stored with a saved script.',
            }),
          ),
          timeoutMs: Type.Optional(
            Type.Integer({
              minimum: CODE_MODE_LIMITS.minTimeoutMs,
              maximum: CODE_MODE_LIMITS.maxTimeoutMs,
              description: 'Execution timeout in milliseconds (default 30000, max 60000).',
            }),
          ),
          saveState: Type.Optional(
            Type.Boolean({
              description: 'Persist returned `nextState` on saved scripts (default true).',
            }),
          ),
          resetState: Type.Optional(
            Type.Boolean({
              description: 'Clear saved `state` when updating a script via action "save".',
            }),
          ),
          event: Type.Optional(
            Type.String({
              pattern: '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$',
              description: 'Event name for action "signal".',
            }),
          ),
          data: Type.Optional(
            Type.Record(Type.String(), Type.Unknown(), {
              description: 'JSON object that waitForEvent returns for action "signal".',
            }),
          ),
          filter: Type.Optional(
            Type.String({
              maxLength: 120,
              description: 'Optional substring filter for action "tools".',
            }),
          ),
        },
        { additionalProperties: false },
      ),
      async (args, api, context, chat, bot, capture) => {
        const account = accountOf(chat);
        if (args.action === 'list') {
          const live = new Map(scriptRuns.live(bot.id, account).map((run) => [run.name, run]));
          const scripts = routineScripts.list(bot.id, account).map((script) => {
            const run = live.get(script.name);
            return run ? { ...script, live: run } : script;
          });
          return {
            scripts,
            count: scripts.length,
          };
        }
        if (args.action === 'tools') {
          const tools = innerTools.descriptors(chat, args.filter);
          return {
            tools,
            count: tools.length,
            note: 'Call any listed tool inside code_mode via `await tools.<name>(args)`. Direct-only write/send/approval tools stay outside code_mode.',
          };
        }
        if (args.action === 'get') {
          if (!args.name) throw new Error('Pass `name` to read a saved routine script.');
          const record = routineScripts.get(bot.id, account, args.name);
          if (!record) throw new Error(`Routine script "${args.name}" not found.`);
          taintFromState(capture.run.rootRunId, record);
          const errorTaint = routineScripts.errorTaint(record.id);
          if (errorTaint)
            deps.markLabels(capture.run.rootRunId, {
              integrity: 'untrusted',
              confidentiality: errorTaint,
            });
          return record;
        }
        if (args.action === 'signal') {
          if (!args.name || !args.event)
            throw new Error('Pass `name` and `event` to signal a waiting script.');
          const delivered = scriptRuns.signal({
            botId: bot.id,
            account,
            name: args.name,
            event: args.event,
            data: args.data ?? {},
            labels: trustOfRoot(capture.run.rootRunId).labels,
          });
          return {
            delivered,
            name: args.name,
            event: args.event,
            ...(delivered
              ? {}
              : { notice: `No scheduled run of "${args.name}" is active, so nothing was sent.` }),
          };
        }
        if (args.action === 'delete') {
          assertCanMutateScripts(chat, capture.run.rootRunId);
          if (!args.name) throw new Error('Pass `name` to delete a saved routine script.');
          const deleted = routineScripts.remove(bot.id, account, args.name);
          return {
            deleted,
            name: args.name,
            ...(deleted ? {} : { notice: `Routine script "${args.name}" was not found.` }),
          };
        }
        if (args.action === 'save') {
          assertCanMutateScripts(chat, capture.run.rootRunId);
          if (!args.name) throw new Error('Pass `name` when saving a routine script.');
          if (!args.description)
            throw new Error('Pass `description` when saving a routine script.');
          if (!args.code) throw new Error('Pass `code` when saving a routine script.');
          const saved = routineScripts.save(bot.id, account, {
            name: args.name,
            description: args.description,
            code: args.code,
            ...(args.inputExample !== undefined ? { inputExample: args.inputExample } : {}),
            ...(args.resetState ? { resetState: true } : {}),
          });
          return {
            saved: true,
            name: saved.name,
            version: saved.version,
            sha256: saved.sha256.slice(0, 12),
            description: saved.description,
            notice: `Saved routine script "${saved.name}" (v${saved.version}). Run it with code_mode action "run" and name "${saved.name}", or schedule it with propose_schedule \`script\`.`,
          };
        }
        const hasName = typeof args.name === 'string' && args.name.trim().length > 0;
        const hasCode = typeof args.code === 'string' && args.code.trim().length > 0;
        if (hasName === hasCode) {
          throw new Error(
            'Pass either `name` (for a saved routine script) or `code` (for an inline script), not both.',
          );
        }
        const saved = hasName ? routineScripts.get(bot.id, account, args.name!) : null;
        if (hasName && !saved) {
          throw new Error(
            `Routine script "${args.name}" not found. Call code_mode action "list" to inspect saved scripts.`,
          );
        }
        if (saved) taintFromState(capture.run.rootRunId, saved);
        const scriptCode = saved ? saved.code : args.code!;
        const outcome = await runCodeMode({
          code: scriptCode,
          input: args.input ?? {},
          state: saved ? saved.state : null,
          timeoutMs: args.timeoutMs,
          tools: innerTools.descriptors(chat),
          signal: context.abortSignal,
          callTool: (toolName, toolArgs, callIndex) =>
            innerTools.call(chat, toolName, toolArgs, innerApi(api, `cm-${callIndex}`), context),
        });

        if (!outcome.ok) {
          const statusKind =
            outcome.status === 'needs_owner_approval' || outcome.status === 'blocked'
              ? 'blocked'
              : 'error';
          const recorded = saved
            ? routineScripts.recordRun(bot.id, account, saved.name, {
                status: statusKind,
                durationMs: outcome.durationMs,
                error: outcome.error,
                taint: taintOfRun(capture.run.rootRunId),
              })
            : null;
          return {
            ok: false,
            ...(saved ? { script: saved.name, version: saved.version } : {}),
            ...(outcome.status ? { status: outcome.status } : {}),
            ...(outcome.tool ? { tool: outcome.tool } : {}),
            ...(outcome.cardId ? { cardId: outcome.cardId } : {}),
            ...(outcome.reason ? { reason: outcome.reason } : {}),
            ...(outcome.destination ? { destination: outcome.destination } : {}),
            ...(outcome.notice ? { notice: outcome.notice } : {}),
            error: outcome.error,
            ...(outcome.step ? { step: outcome.step } : {}),
            toolCalls: outcome.toolCalls,
            durationMs: outcome.durationMs,
            ...(outcome.logs.length ? { logs: outcome.logs } : {}),
            ...(recorded ? { failureCount: recorded.failureCount } : {}),
            hint:
              statusKind === 'blocked'
                ? 'Wait for the owner decision or surface the blocker; do not bypass approval.'
                : saved
                  ? 'Inspect the script with code_mode action "get", fix the failing step and re-save, or fall back to direct tool calls for this run.'
                  : 'Fix the failing step in your script or run the needed read tool directly.',
          };
        }

        const resultRecord = asRecord(outcome.result);
        const hasNextState =
          Boolean(saved) &&
          args.saveState !== false &&
          resultRecord !== null &&
          Object.hasOwn(resultRecord, 'nextState');
        let returnedResult: unknown = outcome.result;
        let stateSaved = false;
        let stateConflict = false;
        if (saved) {
          if (hasNextState && resultRecord) {
            const { nextState, ...rest } = resultRecord;
            try {
              const recorded = routineScripts.recordRun(bot.id, account, saved.name, {
                status: 'ok',
                durationMs: outcome.durationMs,
                nextState,
                loadedState: saved.state,
                taint: taintOfRun(capture.run.rootRunId),
              });
              stateSaved = recorded.stateSaved;
              stateConflict = recorded.stateConflict;
              returnedResult = rest;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              routineScripts.recordRun(bot.id, account, saved.name, {
                status: 'error',
                durationMs: outcome.durationMs,
                error: message,
                taint: taintOfRun(capture.run.rootRunId),
              });
              return {
                ok: false,
                script: saved.name,
                version: saved.version,
                error: message,
                toolCalls: outcome.toolCalls,
                durationMs: outcome.durationMs,
              };
            }
          } else {
            routineScripts.recordRun(bot.id, account, saved.name, {
              status: 'ok',
              durationMs: outcome.durationMs,
            });
          }
        }

        return {
          ok: true,
          ...(saved ? { script: saved.name, version: saved.version, stateSaved } : {}),
          ...(stateConflict
            ? {
                notice:
                  'Another run of this script changed its state first, so nextState was not saved. Run the script again if the cursor must move.',
              }
            : {}),
          toolCalls: outcome.toolCalls,
          durationMs: outcome.durationMs,
          result: returnedResult,
          ...(outcome.logs.length ? { logs: outcome.logs } : {}),
        };
      },
      true,
    ),
  ];
}
