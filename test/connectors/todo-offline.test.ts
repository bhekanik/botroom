import test from 'node:test';
import assert from 'node:assert/strict';
import { Type } from 'typebox';
import { connectorTools, type ConnectorToolDeps } from '../../server/connectors/tools.ts';
import { fake } from '../support/fake.ts';

test('scheduled ms_todo skips job and continuation creation with no eligible online computer', async () => {
  const { personal } = connectorTools<() => unknown>({
    Type,
    tool: (_name, _description, _schema, invoke) => () =>
      invoke(
        { action: 'tasks' } as Parameters<typeof invoke>[0],
        { taskId: 'task' },
        {},
        { id: 'task-chat', lineage: [] },
        { id: 'bot' },
        fake<Parameters<typeof invoke>[5]>({}),
      ),
    deps: fake<ConnectorToolDeps>({
      store: { run: () => ({ rootRunId: 'scheduled' }) },
      scheduledRoot: (root) => root === 'scheduled',
      accountOf: () => 'owner',
      execution: { canReadTodos: () => false },
      todoOperations: { start: async () => assert.fail('must not create an operation') },
    }),
  });
  assert.partialDeepStrictEqual(await personal[0]!(), {
    status: 'unavailable',
    code: 'no_online_worker',
  });
});
