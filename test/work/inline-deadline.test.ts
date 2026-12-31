import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { Type } from 'typebox';
import { workTools } from '../../server/work/tools.ts';
import type { WorkToolOptions } from '../../server/work/work-tool-contracts.ts';
import { fake } from '../support/fake.ts';

test(
  'message_bot returns the current partial reply on time even if the child and cancellation never settle',
  { timeout: 5000 },
  async () => {
    const parent = {
      id: 'run',
      rootRunId: 'run',
      deadline: Date.now() + 2000,
      created: Date.now(),
    };
    let childDeadline = 0;
    let submissions = 0;
    const stopped: string[] = [];
    const finished: string[] = [];
    const { delegation } = workTools<() => unknown>({
      Type,
      tool: (_name, _description, _schema, run) => () =>
        run(
          { bot: 'specialist', message: 'Check the latest status.' } as Parameters<typeof run>[0],
          fake<Parameters<typeof run>[1]>({ taskId: 'task' }),
          ctx,
          fake<Parameters<typeof run>[3]>({
            id: 'desk',
            rootId: 'desk',
            botId: 'lead',
            lineage: [],
          }),
          fake<Parameters<typeof run>[4]>({ name: 'Lead', id: 'lead' }),
          { run: parent, stopEpoch: 0 },
        ),
      deps: fake<WorkToolOptions<object>['deps']>({
        accountOf: () => 'owner',
        store: {
          run: () => parent,
          latestRun: () => ({ requestId: 'delegate-task', id: 'childrun', status: 'running' }),
          bot: () => ({ id: 'specialist', name: 'Specialist' }),
          delegatedChat: () => ({ id: 'child' }),
        },
        stopEpochs: new Map(),
        delegatedRuns: {
          busyTask: () => undefined,
          reserve: () => {},
          attach: () => {},
          finish: (_id, status) => {
            finished.push(status);
          },
        },
        delegatedModels: { clear: () => {} },
        policy: { decide: () => ({ decision: 'allow' }) },
        attenuateFor: () => ({}),
        modelFallback: { attempts: () => [] },
        submit: async (_id, _body, _request, run) => {
          submissions++;
          childDeadline = run!.deadline;
          return { wait: () => new Promise<never>(() => {}) };
        },
        stopTree: (id) => {
          stopped.push(id);
          return new Promise<never>(() => {});
        },
        monitor: async () => ({
          entries: [
            { kind: 'botroom.input', data: { runId: 'childrun' } },
            {
              model: [{ role: 'assistant', content: [{ type: 'text', text: 'Partial finding' }] }],
            },
          ],
        }),
      }),
    });
    assert.partialDeepStrictEqual(await delegation[0]!(), {
      status: 'timed_out',
      reply: 'Partial finding',
    });
    assert.equal(submissions, 1);
    assert.deepEqual(stopped, ['child']);
    assert.deepEqual(finished, ['failed']);
    assert.ok(Date.now() >= childDeadline && Date.now() < parent.deadline);
  },
);
