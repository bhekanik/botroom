import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { Harness, createRegistry } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { repairDanglingPiOwners } from '../../server/runtime/wire/pi-owner-repair.ts';

test('repairDanglingPiOwners strips dangling conversation and task owner references while keeping valid links and preventing reconcile livelock', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-pi-owner-repair-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const piDbPath = join(dir, 'pi.sqlite');

  assert.deepEqual(repairDanglingPiOwners(piDbPath), { conversations: 0, tasks: 0 });

  const storage = await openNodeSqliteStorage(piDbPath);
  await storage.close(ctx);

  const db = new DatabaseSync(piDbPath);
  try {
    db.prepare(
      'INSERT INTO conversations (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)',
    ).run(100, null, null, JSON.stringify({ id: 100, createdAt: 1, title: 'Valid parent' }));
    db.prepare(
      'INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      200,
      100,
      'pi.generation',
      'terminal',
      0,
      0,
      JSON.stringify({
        id: 200,
        conversationId: 100,
        kind: 'pi.generation',
        version: 1,
        input: {},
        background: false,
        abortRequested: false,
        state: { status: 'terminal', outcome: { status: 'completed', result: {} } },
        startedAt: 1,
        endedAt: 2,
      }),
    );
    db.prepare(
      'INSERT INTO conversations (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)',
    ).run(
      101,
      100,
      200,
      JSON.stringify({
        id: 101,
        createdAt: 2,
        owner: { conversationId: 100, taskId: 200 },
      }),
    );
    db.prepare(
      'INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      250,
      101,
      'pi.generation',
      'terminal',
      0,
      0,
      JSON.stringify({
        id: 250,
        conversationId: 101,
        kind: 'pi.generation',
        version: 1,
        input: {},
        owner: 777777,
        background: false,
        abortRequested: false,
        state: { status: 'terminal', outcome: { status: 'completed', result: {} } },
        startedAt: 2,
        endedAt: 3,
      }),
    );
    db.prepare(
      'INSERT INTO conversations (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)',
    ).run(
      102,
      100,
      999999,
      JSON.stringify({
        id: 102,
        createdAt: 3,
        owner: { conversationId: 100, taskId: 999999 },
      }),
    );
    db.prepare(
      'INSERT INTO conversations (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)',
    ).run(103, 100, 999998, JSON.stringify({ id: 103, createdAt: 3 }));
    db.prepare(
      'INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      300,
      102,
      'pi.generation',
      'running',
      0,
      0,
      JSON.stringify({
        id: 300,
        conversationId: 102,
        kind: 'pi.generation',
        version: 1,
        input: {},
        owner: 888888,
        background: false,
        abortRequested: false,
        state: { status: 'running', checkpoint: { phase: 'request', attempt: 1 } },
        startedAt: 4,
      }),
    );
  } finally {
    db.close();
  }

  const repaired = repairDanglingPiOwners(piDbPath);
  assert.deepEqual(repaired, { conversations: 2, tasks: 2 });
  assert.deepEqual(repairDanglingPiOwners(piDbPath), { conversations: 0, tasks: 0 });

  const checkDb = new DatabaseSync(piDbPath, { readOnly: true });
  try {
    const validConv = checkDb
      .prepare(
        'SELECT owner_conversation_id, owner_task_id, record FROM conversations WHERE id = 101',
      )
      .get() as {
      owner_conversation_id: number | null;
      owner_task_id: number | null;
      record: string;
    };
    assert.equal(validConv.owner_conversation_id, 100);
    assert.equal(validConv.owner_task_id, 200);
    assert.equal(
      (JSON.parse(validConv.record) as { owner?: { taskId?: number } }).owner?.taskId,
      200,
    );

    const fixedConv = checkDb
      .prepare(
        'SELECT owner_conversation_id, owner_task_id, record FROM conversations WHERE id = 102',
      )
      .get() as {
      owner_conversation_id: number | null;
      owner_task_id: number | null;
      record: string;
    };
    assert.equal(fixedConv.owner_conversation_id, null);
    assert.equal(fixedConv.owner_task_id, null);
    assert.equal((JSON.parse(fixedConv.record) as { owner?: unknown }).owner, undefined);

    const fixedColConv = checkDb
      .prepare(
        'SELECT owner_conversation_id, owner_task_id, record FROM conversations WHERE id = 103',
      )
      .get() as {
      owner_conversation_id: number | null;
      owner_task_id: number | null;
      record: string;
    };
    assert.equal(fixedColConv.owner_conversation_id, null);
    assert.equal(fixedColConv.owner_task_id, null);

    const fixedTerminalTask = JSON.parse(
      (checkDb.prepare('SELECT record FROM tasks WHERE id = 250').get() as { record: string })
        .record,
    ) as { owner?: unknown };
    assert.equal(fixedTerminalTask.owner, undefined);

    const fixedTask = JSON.parse(
      (checkDb.prepare('SELECT record FROM tasks WHERE id = 300').get() as { record: string })
        .record,
    ) as { owner?: unknown };
    assert.equal(fixedTask.owner, undefined);
  } finally {
    checkDb.close();
  }

  const reopened = await openNodeSqliteStorage(piDbPath);
  const harness = await Harness.open(
    reopened,
    { models: createModels(), registry: createRegistry() },
    ctx,
  );
  t.after(() => harness.close(ctx));
  await Promise.race([
    harness.waitForIdle(ctx),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Harness did not settle after repair')), 3000),
    ),
  ]);
});
