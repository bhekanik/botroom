import { validateToolArguments } from '@earendil-works/pi-ai';
import type { TSchema } from 'typebox';
import type { Context } from '@earendil-works/chord/context';
import type { CodeModeToolCallOutcome, CodeModeToolDescriptor } from './code-mode-runner.ts';

export type InnerToolChat = { id: string; parentId: string | null; lineage: string[] };
export type InnerToolApi = {
  conversationId: string;
  taskId: string;
  callId: string;
  [key: string]: unknown;
};
export type InnerToolOutput = {
  output: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
};
export type InnerToolDefinition = {
  name: string;
  description: string;
  parameters: TSchema;
  execute: (args: unknown, api: InnerToolApi, context: Context) => Promise<InnerToolOutput>;
};
export type InnerToolDeps = {
  callableTool(name: string, args?: Record<string, unknown> | null): boolean;
  directOnlyReason(name: string): string;
  hiddenTools(chat: InnerToolChat): ReadonlySet<string>;
  toolDefinitions(): ReadonlyMap<string, InnerToolDefinition>;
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

function decodeInnerToolOutput(output: InnerToolOutput | null | undefined): unknown {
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

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export const innerApi = (api: InnerToolApi, key: string): InnerToolApi => ({
  ...api,
  taskId: `${api.taskId}:${key}`,
  callId: `${api.callId}:${key}`,
});

export function createInnerTools(deps: InnerToolDeps) {
  const { callableTool, directOnlyReason, hiddenTools, toolDefinitions } = deps;

  function descriptors(chat: InnerToolChat, filter?: string): CodeModeToolDescriptor[] {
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

  async function call(
    chat: InnerToolChat,
    toolName: string,
    toolArgs: Record<string, unknown>,
    api: InnerToolApi,
    context: Context,
  ): Promise<CodeModeToolCallOutcome> {
    if (!callableTool(toolName, toolArgs)) {
      return { ok: false, error: directOnlyReason(toolName) };
    }
    if (hiddenTools(chat).has(toolName)) {
      return { ok: false, error: `Tool "${toolName}" is not available in this chat.` };
    }
    const definition = toolDefinitions().get(toolName);
    if (!definition) {
      return { ok: false, error: `Tool "${toolName}" is not registered.` };
    }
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
          id: api.callId,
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
    let rawOutput: InnerToolOutput;
    try {
      rawOutput = await definition.execute(validatedArgs, api, context);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    const parsed = decodeInnerToolOutput(rawOutput);
    const record = asRecord(parsed);
    if (record && (record.status === 'needs_owner_approval' || record.status === 'blocked')) {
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
  }

  return { descriptors, call };
}

export type InnerTools = ReturnType<typeof createInnerTools>;
