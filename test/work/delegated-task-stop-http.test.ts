import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { household, until } from '../support/delegation-fixture.ts';

test(
  'HTTP Stop cancels a teammate after the caller slice completes',
  { timeout: 30_000 },
  async (t) => {
    const h = await household(t);
    const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
    const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-astra' });
    const chat = await h.runtime.createChat(lead.id);
    h.script.current = (call) =>
      call.id === 'gpt-6-astra'
        ? { hang: true }
        : call.step === 0
          ? {
              tool: [
                'message_bot',
                { bot: pa.id, message: 'Prepare a substantial plan', mode: 'background' },
              ],
            }
          : { text: 'PA is preparing it.' };
    await h.send('owner', chat.id, 'Ask PA');
    const root = h.runtime.store.latestRun(chat.id);
    assert.ok(root);
    assert.equal(root.status, 'completed');
    await until(
      () =>
        h.runtime.store.db
          .prepare(
            "SELECT 1 FROM delegated_runs WHERE parentChatId=? AND mode='background' AND status='running'",
          )
          .get(chat.id),
      10_000,
    );
    const operationId = randomUUID();
    const response = await h.owner.post(`/api/v1/runs/${root.id}/stop`, { operationId });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.match(JSON.stringify(response.body), /cancellation_requested/);
    const task = h.runtime.store.db
      .prepare(
        "SELECT status,childChatId FROM delegated_runs WHERE parentChatId=? AND mode='background'",
      )
      .get(chat.id);
    assert.ok(task);
    assert.equal(task?.status, 'cancelled');
    assert.ok(typeof task.childChatId === 'string' && !h.runtime.store.run(task.childChatId));
  },
);
