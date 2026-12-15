import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { Execution } from '../../server/execution/execution.ts';
import { Vault } from '../../server/vault/vault.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { DispatchedJob, WorkerMessage } from '../../server/execution/index.ts';

type Sent = { type: string; jobId?: string; generation?: number; job: DispatchedJob };

class Socket extends EventEmitter {
  readyState = 1;
  messages: Sent[] = [];
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function fixture(t: TestContext, botIds = ['bot']) {
  const db = new DatabaseSync(':memory:');
  const execution = new Execution(db, { now: () => 100_000, maxJobMs: 60_000 });
  const vault = new Vault(db, 'test-server-secret');
  execution.secrets = vault;
  vault.owns = (account, botId) => account === 'owner' && botId !== 'theirs';
  t.after(() => {
    execution.close();
    db.close();
  });
  const { code } = execution.createEnrollment({ capabilities: ['exec:general'], botIds });
  const identity = execution.enroll({ code, name: 'BuildHost' });
  const socket = new Socket();
  execution.attach(identity.workerId, socket);
  execution.receive(
    identity.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general'],
        platform: 'test',
        resources: { freeMemory: 1000, cpuLoad: 0 },
      },
    }),
  );
  return { db, execution, vault, socket, workerId: identity.workerId };
}

test('a secret reference outside a shell command is rejected before it is stored', (t) => {
  const { db, execution, socket } = fixture(t);
  assert.throws(
    () =>
      execution.submit(
        { kind: 'file', workspaceId: 'home', action: 'read', path: '{{secret:token}}' },
        { botId: 'bot', chatId: 'chat', requestId: 'secret-3' },
      ),
    /Secrets can be used in computer commands only/,
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM execution_jobs').get()!.n, 0);
  execution.tick();
  assert.deepEqual(
    socket.messages.filter((message) => message.type === 'execute'),
    [],
  );
});
