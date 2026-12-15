import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalTools, todoArgs } from '../../server/tools/local-tools.ts';

test('Microsoft To Do exposes fixed read commands; a mutation is refused and user text cannot become a flag or a command', () => {
  assert.deepEqual(todoArgs({ action: 'tasks', limit: 3 }), [
    '--format',
    'json',
    '--context',
    'none',
    'tasks',
    'list',
    '--status',
    'open',
    '--sort',
    'due',
    '--limit',
    '3',
  ]);
  for (const action of ['add', 'delete', 'sh'])
    assert.throws(() => todoArgs({ action }), /Unsupported read-only/);
  assert.throws(() => todoArgs({ action: 'tasks', status: '--yes' }), /status/);
  const query = '--yes; touch /tmp/should-not-run';
  const args = todoArgs({ action: 'search', query, list: '$(touch /tmp/nope)' });
  assert.deepEqual(args.slice(-2), ['--', query]);
  assert.ok(args.includes('--list=$(touch /tmp/nope)'));
  assert.deepEqual(todoArgs({ action: 'show', task_id: '--help' }).slice(-2), ['--', '--help']);
});
test('the connector runs without a shell and returns bounded task data with no task bodies', async () => {
  const calls: {
    binary: string;
    args: string[];
    options: { timeout: number; maxBuffer: number; shell?: boolean };
  }[] = [];
  const local = new LocalTools({
    run: async (binary, args, options) => {
      calls.push({ binary, args, options });
      return {
        stdout: JSON.stringify({
          schema_version: 2,
          sync: { state: 'ready' },
          context: null,
          items: [1, 2, 3].map((i) => ({
            id: `task-${i}`,
            title: `Task ${i}`,
            body: { content: 'Private notes' },
            graph_id: 'not-needed',
            status: 'notStarted',
          })),
        }),
      };
    },
  });
  const result = await local.readTodos({ action: 'tasks', limit: 2 });
  assert.equal(calls[0]!.binary, 'ms-todo');
  assert.equal(calls[0]!.options.shell, undefined);
  assert.deepEqual(
    (result.items as { title: unknown }[]).map((item) => item.title),
    ['Task 1', 'Task 2'],
  );
  assert.equal(result.truncated, true);
  assert.equal(JSON.stringify(result).includes('Private notes'), false);
});
