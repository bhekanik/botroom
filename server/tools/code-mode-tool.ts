import { validateToolArguments } from '@earendil-works/pi-ai';
import type { Static, TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import type { Context } from '@earendil-works/chord';
import { CODE_MODE_LIMITS, runCodeMode } from './code-mode-runner.ts';
import type { CodeModeToolDescriptor } from './code-mode-runner.ts';
import type { RoutineScriptStore } from './code-mode-store.ts';

type ToolChat = { id: string; parentId: string | null; lineage: string[] };
type ToolBot = { id: string };
type ToolApi = { conversationId: string; taskId: string; callId: string; [key: string]: unknown };
type ToolCapture = {
  run: { id: string; rootRunId: string; chatId: string; deadline: number };
  taskId: string;
};
type ToolOutput = {
  output: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
};
type CallableToolDefinition = {
  name: string;
  description: string;
  parameters: TSchema;
  execute: (args: unknown, api: ToolApi, context: Context) => Promise<ToolOutput>;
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

export type CodeModeToolDeps = {
  routineScripts: RoutineScriptStore;
  accountOf(chat: ToolChat): string;
  humanTurn(chat: ToolChat): unknown;
  trustOfRoot(rootRunId: string | null | undefined): {
    untrusted: unknown;
    unattended: boolean;
  };
  callableTool(name: string, args?: Record<string, unknown> | null): boolean;
  directOnlyReason(name: string): string;
  hiddenTools(chat: ToolChat): ReadonlySet<string>;
  toolDefinitions(): ReadonlyMap<string, CallableToolDefinition>;
};

const MAX_TOOL_DESCRIPTION_CHARS = 200;

function compactDescription(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat;
  if (sentence.length <= MAX_TOOL_DESCRIPTION_CHARS) return sentence;
  return `${sentence.slice(0, MAX_TOOL_DESCRIPTION_CHARS - 1).trimEnd()}…`;
}

function compactParameters(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object') return {};
  const obj = schema as {
    type?: unknown;
    properties?: Record<
      string,
      { type?: unknown; description?: unknown; enum?: unknown; anyOf?: unknown }
    >;
    required?: unknown;
  };
  if (!obj.properties || typeof obj.properties !== 'object') return {};
  const required = new Set(Array.isArray(obj.required) ? obj.required.map(String) : []);
  return Object.fromEntries(
    Object.entries(obj.properties).map(([key, prop]) => [
      key,
      {
        ...(prop.type ? { type: prop.type } : {}),
        ...(required.has(key) ? { required: true } : {}),
        ...(typeof prop.description === 'string'
          ? { description: compactDescription(prop.description) }
          : {}),
      },
    ]),
  );
}

function decodeToolOutput(output: ToolOutput | null | undefined): unknown {
  if (!output || !Array.isArray(output.output)) return null;
  const text = output.output
    .filter((item): item is { type: 'text'; text: string } => item.type === 'text')
    .map((item) => item.text)
    .join('\n')
    .trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function codeModeTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: DefineTool<Tool>;
  Type: typeof TypeBuilder;
  deps: CodeModeToolDeps;
}) {
  const {
    routineScripts,
    accountOf,
    humanTurn,
    trustOfRoot,
    callableTool,
    directOnlyReason,
    hiddenTools,
    toolDefinitions,
  } = deps;

  function visibleDescriptors(chat: ToolChat, filter?: string): CodeModeToolDescriptor[] {
    const hidden = hiddenTools(chat);
    const needle = filter?.trim().toLowerCase() ?? '';
    const list: CodeModeToolDescriptor[] = [];
    for (const [name, def] of toolDefinitions()) {
      if (hidden.has(name) || !callableTool(name)) continue;
      const description = compactDescription(def.description);
      if (
        needle &&
        !name.toLowerCase().includes(needle) &&
        !description.toLowerCase().includes(needle)
      )
        continue;
      list.push({
        name,
        description,
        parameters: compactParameters(def.parameters),
      });
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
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
      'Run or manage repeatable JavaScript routine scripts in an isolated sandbox with programmatic access to read and compute tools via `await tools.<toolName>(args)` (or `await tools.call(name, args)`). Use action "run" with `code` for one-shot multi-step fetch/filter/join/compute work, or with `name` to execute a saved routine script with its persisted `state` cursor. Use action "save" to crystallize fixed deterministic routine steps into a reusable script for future runs and schedules (return `{ ...data, nextState }` to persist a cursor across runs). Use "list" to inspect saved scripts, "get" to read/repair one, "delete" to remove one, and "tools" to inspect callable tools and parameter shapes. Write, send, approval, and interactive tools stay direct-only: compute and return a structured plan from code_mode, then invoke write tools directly. Scripts fail loud on unexpected shapes instead of swallowing errors.',
      Type.Object(
        {
          action: Type.Union([
            Type.Literal('run'),
            Type.Literal('save'),
            Type.Literal('list'),
            Type.Literal('get'),
            Type.Literal('delete'),
            Type.Literal('tools'),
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
                'Async JavaScript function body. Globals: `input`, `state`, `tools`, `log`. Return a JSON-serializable object (include `nextState` to update saved state).',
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
          const scripts = routineScripts.list(bot.id, account);
          return {
            scripts,
            count: scripts.length,
          };
        }
        if (args.action === 'tools') {
          const tools = visibleDescriptors(chat, args.filter);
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
          return record;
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
            notice: `Saved routine script "${saved.name}" (v${saved.version}). Run it with code_mode action "run" and name "${saved.name}", or reference it in a schedule prompt.`,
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
        const scriptCode = saved ? saved.code : args.code!;
        const descriptors = visibleDescriptors(chat);
        const hidden = hiddenTools(chat);
        const defs = toolDefinitions();
        const outcome = await runCodeMode({
          code: scriptCode,
          input: args.input ?? {},
          state: saved ? saved.state : null,
          timeoutMs: args.timeoutMs,
          tools: descriptors,
          signal: context.abortSignal,
          callTool: async (toolName, toolArgs, callIndex) => {
            if (!callableTool(toolName, toolArgs)) {
              return { ok: false, error: directOnlyReason(toolName) };
            }
            if (hidden.has(toolName)) {
              return { ok: false, error: `Tool "${toolName}" is not available in this chat.` };
            }
            const definition = defs.get(toolName);
            if (!definition) {
              return { ok: false, error: `Tool "${toolName}" is not registered.` };
            }
            const subCallId = `${api.callId}:cm-${callIndex}`;
            const subApi: ToolApi = {
              ...api,
              taskId: `${api.taskId}:cm-${callIndex}`,
              callId: subCallId,
            };
            let validatedArgs: unknown;
            try {
              validatedArgs = validateToolArguments(
                {
                  name: definition.name,
                  description: definition.description,
                  parameters: definition.parameters,
                },
                {
                  type: 'toolCall',
                  id: subCallId,
                  name: definition.name,
                  arguments: toolArgs as Parameters<typeof validateToolArguments>[1]['arguments'],
                },
              );
            } catch (error) {
              return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              };
            }
            let rawOutput: ToolOutput;
            try {
              rawOutput = await definition.execute(validatedArgs, subApi, context);
            } catch (error) {
              return {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              };
            }
            const parsed = decodeToolOutput(rawOutput);
            const record = asRecord(parsed);
            if (
              record &&
              (record.status === 'needs_owner_approval' || record.status === 'blocked')
            ) {
              const status = String(record.status);
              const reason = typeof record.reason === 'string' ? record.reason : undefined;
              const notice = typeof record.notice === 'string' ? record.notice : undefined;
              const cardId = typeof record.cardId === 'string' ? record.cardId : undefined;
              const destination =
                typeof record.destination === 'string' || Array.isArray(record.destination)
                  ? (record.destination as string | string[])
                  : undefined;
              return {
                ok: false,
                error: notice ?? reason ?? `${toolName} returned ${status}.`,
                abort: {
                  status,
                  tool: toolName,
                  ...(cardId ? { cardId } : {}),
                  ...(reason ? { reason } : {}),
                  ...(destination !== undefined ? { destination } : {}),
                  ...(notice ? { notice } : {}),
                },
              };
            }
            return { ok: true, value: parsed };
          },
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
        if (saved) {
          if (hasNextState && resultRecord) {
            const { nextState, ...rest } = resultRecord;
            try {
              const recorded = routineScripts.recordRun(bot.id, account, saved.name, {
                status: 'ok',
                durationMs: outcome.durationMs,
                nextState,
              });
              stateSaved = recorded.stateSaved;
              returnedResult = rest;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              routineScripts.recordRun(bot.id, account, saved.name, {
                status: 'error',
                durationMs: outcome.durationMs,
                error: message,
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
