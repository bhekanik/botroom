import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONNECTION_READS, READ_TOOLS, WRITE_TOOLS } from '../server/connectors/managed/catalog.ts';
import { ARGUMENT_EFFECT_TOOLS, EFFECT_TOOL_NAMES, toolEffect } from '../server/policy/effects.ts';
import { validateRule } from '../server/policy/rule-validation.ts';
import { TOOL_SINKS } from '../server/policy/tool-sinks.ts';
import type { ToolArgs, ToolSink } from '../server/policy/tool-sinks.ts';

export const ARGUMENT_TOOL_SAMPLES: Readonly<Record<string, ToolArgs>> = Object.freeze({
  web_read: { url: 'https://example.com/' },
  message_bot: { bot: 'bot-a' },
  change_setting: { setting: 'timezone', value: 'UTC' },
  computer_run: { command: 'ls' },
  worker_command: { workspaceId: 'scratch', command: 'node-version' },
  native_agent: { workspaceId: 'scratch', engine: 'claude' },
  t3_thread: { action: 'show', threadId: 'thread-1' },
  workspace_file: { workspaceId: 'scratch', action: 'read', path: 'note.txt' },
  home_assistant: { action: 'states' },
  manage_schedule: { action: 'list' },
  code_mode: { action: 'list' },
});

export function toolGovernanceProblems(
  sinks: Readonly<Record<string, ToolSink>> = TOOL_SINKS,
  resolveEffect: (name: string, args: ToolArgs) => unknown = toolEffect,
): string[] {
  const problems: string[] = [];
  const sinkNames = Object.keys(sinks);
  const sinkSet = new Set(sinkNames);

  for (const name of sinkNames) {
    const sample = ARGUMENT_EFFECT_TOOLS.has(name) ? ARGUMENT_TOOL_SAMPLES[name] : {};
    if (ARGUMENT_EFFECT_TOOLS.has(name) && !sample) {
      problems.push(`ARGUMENT_EFFECT_TOOLS entry ${name} needs a sample in ARGUMENT_TOOL_SAMPLES.`);
      continue;
    }
    try {
      const effect = resolveEffect(name, sample ?? {});
      if (!effect) problems.push(`TOOL_SINKS entry ${name} returned no toolEffect.`);
    } catch {
      problems.push(`TOOL_SINKS entry ${name} has no toolEffect mapping.`);
    }
  }

  for (const name of EFFECT_TOOL_NAMES) {
    if (!sinkSet.has(name))
      problems.push(`effects.ts tool ${name} is missing from TOOL_SINKS in tool-sinks.ts.`);
  }
  for (const name of Object.keys(CONNECTION_READS)) {
    if (!sinkSet.has(name))
      problems.push(`CONNECTION_READS entry ${name} is missing from TOOL_SINKS.`);
  }

  for (const entry of READ_TOOLS) {
    const sink = sinks[entry.name];
    if (!sink) {
      problems.push(`Managed read tool ${entry.name} is missing from TOOL_SINKS.`);
      continue;
    }
    if (sink.sink !== 'net.read' || sink.dataClass !== 'private')
      problems.push(`Managed read tool ${entry.name} must declare private net.read sink.`);
    if ((resolveEffect(entry.name, {}) as { action?: string } | null)?.action !== 'inspect')
      problems.push(`Managed read tool ${entry.name} must map to inspect effect.`);
  }

  for (const entry of WRITE_TOOLS) {
    const sink = sinks[entry.name];
    if (!sink) {
      problems.push(`Managed write tool ${entry.name} is missing from TOOL_SINKS.`);
      continue;
    }
    if (sink.sink !== 'net.send' || sink.via !== 'connection_write')
      problems.push(`Managed write tool ${entry.name} must declare net.send via connection_write.`);
    if ((resolveEffect(entry.name, {}) as { action?: string } | null)?.action !== 'connector_write')
      problems.push(`Managed write tool ${entry.name} must map to connector_write effect.`);
  }

  let threwOnUnknown = false;
  try {
    resolveEffect('__unregistered_governance_probe__', {});
  } catch {
    threwOnUnknown = true;
  }
  if (!threwOnUnknown) problems.push('Unknown tools must fail closed in toolEffect.');

  const forbiddenRules: unknown[] = [
    { scope: 'global', action: 'computer_run', decision: 'allow' },
    { scope: 'global', action: 'connector_write', decision: 'allow' },
    { scope: 'global', action: 'file_read', decision: 'allow', workspaceId: 'w', path: '*' },
    { scope: 'global', action: 'unknown_action', decision: 'allow' },
  ];
  for (const rule of forbiddenRules) {
    try {
      validateRule(rule);
      problems.push(`Forbidden blanket or unknown rule passed validation: ${JSON.stringify(rule)}`);
    } catch {}
  }

  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = toolGovernanceProblems();
  if (problems.length) {
    console.error(`Tool governance failed:\n${problems.join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Tool governance holds: ${Object.keys(TOOL_SINKS).length} sinks, ${READ_TOOLS.length} managed reads and ${WRITE_TOOLS.length} managed writes match effects and fail closed.`,
    );
  }
}
