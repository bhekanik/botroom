import assert from 'node:assert/strict';
import test from 'node:test';
import { plan } from '../../ops/dev-sweep/sweep.ts';

type PlanInput = Parameters<typeof plan>[0];

const browser =
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless --user-data-dir=/tmp/playwright_chromiumdev_profile-a --remote-debugging-pipe';
const stopped = (input: Partial<PlanInput> & Pick<PlanInput, 'processes'>) =>
  plan({ clients: {}, seen: {}, now: 1000, ...input }).stops.map((stop) => stop.pid);

test("stops only the unowned shapes, and leaves a live run and a person's browser alone", () => {
  assert.deepEqual(
    stopped({
      processes: [
        { pid: 10, ppid: 1, command: 'node e2e/start-fixtures.mjs' },
        { pid: 11, ppid: 1, command: 'node e2e/fixture-server.mjs' },
        { pid: 12, ppid: 1, command: browser },
        { pid: 20, ppid: 99, command: 'node e2e/start-fixtures.mjs' },
        { pid: 21, ppid: 99, command: browser },
        {
          pid: 22,
          ppid: 1,
          command: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        },
        { pid: 23, ppid: 1, command: `${browser} --type=renderer` },
      ],
    }),
    [10, 11, 12],
  );
});
