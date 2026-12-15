import test from 'node:test';
import assert from 'node:assert/strict';
import { toolEffect } from '../../server/policy/effects.ts';
import { TOOL_SINKS } from '../../server/policy/tool-sinks.ts';
import { toolGovernanceProblems } from '../../scripts/check-tool-governance.ts';

test('tool governance passes on the current registry and fails when static, branched, connector or argument-dependent tools lose a sink or effect', () => {
  assert.deepEqual(toolGovernanceProblems(), []);

  for (const missing of ['gmail_send', 'work_open', 'mail_read']) {
    const partial = { ...TOOL_SINKS };
    delete partial[missing];
    const problems = toolGovernanceProblems(partial);
    assert.ok(
      problems.some((line) => line.includes(missing)),
      `expected missing sink error for ${missing}`,
    );
  }

  const withUnmapped = {
    ...TOOL_SINKS,
    invented_tool: { sink: 'local_read' as const, dataClass: 'run' as const },
  };
  const missingEffect = toolGovernanceProblems(withUnmapped);
  assert.ok(missingEffect.some((line) => line.includes('invented_tool has no toolEffect mapping')));

  const brokenArgTool = toolGovernanceProblems(TOOL_SINKS, (name, args) => {
    if (name === 'change_setting') throw new Error('Unknown tool effect; denied.');
    return toolEffect(name, args);
  });
  assert.ok(
    brokenArgTool.some((line) => line.includes('change_setting has no toolEffect mapping')),
  );
});
