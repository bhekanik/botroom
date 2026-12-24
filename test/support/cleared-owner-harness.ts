import { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { Harness, createRegistry } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { clearPiConversation } from '../../server/conversation/conversation-clear.ts';

const [path] = process.argv.slice(2) as [string];
const ended = { status: 'terminal', outcome: { status: 'completed', result: { text: 'private' } } };
const running = { status: 'running', checkpoint: { phase: 'request', attempt: 1 } };

await (await openNodeSqliteStorage(path)).close(ctx);
const db = new DatabaseSync(path);
const conversation = (id: number, owner?: { conversationId: number; taskId: number }) =>
  db
    .prepare(
      'INSERT INTO conversations (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)',
    )
    .run(
      id,
      owner?.conversationId ?? null,
      owner?.taskId ?? null,
      JSON.stringify({ id, ...(owner ? { owner } : {}) }),
    );
const task = (
  id: number,
  conversationId: number,
  kind: string,
  state: { status: string },
  owner?: number,
) =>
  db
    .prepare(
      'INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, ?, ?, 0, 0, ?)',
    )
    .run(
      id,
      conversationId,
      kind,
      state.status,
      JSON.stringify({
        id,
        conversationId,
        kind,
        version: 1,
        input: { text: 'private' },
        ...(owner === undefined ? {} : { owner }),
        background: false,
        abortRequested: false,
        state,
        startedAt: 1,
        ...(state.status === 'terminal' ? { endedAt: 2 } : {}),
      }),
    );
conversation(100);
task(200, 100, 'pi.generation', ended);
task(201, 100, 'pi.tool', ended, 200);
conversation(101, { conversationId: 100, taskId: 201 });
task(202, 101, 'pi.generation', ended);

const storage = await openNodeSqliteStorage(path);
await clearPiConversation(
  (storage as unknown as { db: Parameters<typeof clearPiConversation>[0] }).db,
  '100',
  ['101'],
);
await storage.close(ctx);
console.log(
  JSON.stringify({
    tasks: db.prepare('SELECT id FROM tasks ORDER BY id').all(),
    leaked: db.prepare("SELECT count(*) AS n FROM tasks WHERE record LIKE '%private%'").get(),
  }),
);
task(300, 101, 'pi.generation', running);
db.close();

const harness = await Harness.open(
  await openNodeSqliteStorage(path),
  { models: createModels(), registry: createRegistry() },
  ctx,
);
await harness.waitForIdle(ctx);
await harness.close(ctx);
console.log('settled');
