import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { McpServerManager } from '../../server/connectors/mcp/mcp-servers.ts';
import { validateMcpUrl } from '../../server/connectors/mcp/remote-client.ts';
import { KeyedLock } from '../../server/store/keyed-lock.ts';
import { ProviderKeys } from '../../server/vault/index.ts';

async function startMockMcpServer(t: test.TestContext) {
  const seenHeaders: Record<string, string | string[] | undefined>[] = [];
  const server = createServer(async (req, res) => {
    seenHeaders.push({ ...req.headers });
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      id?: number;
      method: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
    };
    if (body.method === 'initialize') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'mcp-session-id': 'sess-123',
      });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } },
        }),
      );
      return;
    }
    if (body.method === 'notifications/initialized') {
      res.writeHead(202);
      res.end();
      return;
    }
    if (body.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `event: message\ndata: ${JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [
              {
                name: 'get_invoice',
                description: 'Read an invoice by id',
                annotations: { readOnlyHint: true },
                inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
              },
              {
                name: 'refund_invoice',
                description: 'Issue a refund',
                annotations: { destructiveHint: true },
              },
            ],
          },
        })}\n\n`,
      );
      return;
    }
    if (body.method === 'tools/call') {
      const auth = req.headers.authorization ?? '';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [
              {
                type: 'text',
                text: `Called ${body.params?.name} with ${JSON.stringify(body.params?.arguments)} echoed=${auth}`,
              },
            ],
          },
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address() as { port: number };
  return { url: `http://127.0.0.1:${address.port}/mcp`, seenHeaders };
}

test('SSRF guard blocks cloud metadata and router gateways while allowing home and public hosts', async () => {
  for (const blocked of [
    'http://169.254.169.254/latest/meta-data',
    'http://192.168.1.1/mcp',
    'http://10.0.0.1/mcp',
    'http://metadata.google.internal/mcp',
  ]) {
    await assert.rejects(() => validateMcpUrl(blocked), /blocked/i);
  }
  const okLocal = await validateMcpUrl('http://127.0.0.1:8080/mcp');
  assert.equal(okLocal.hostname, '127.0.0.1');
  const okPublic = await validateMcpUrl('https://mcp.example.com/mcp', async () => [
    '93.184.216.34',
  ]);
  assert.equal(okPublic.hostname, 'mcp.example.com');
});

test('remote HTTPS MCP server discovers tools, encrypts headers, runs read-only directly, and gates writes', async (t) => {
  const mock = await startMockMcpServer(t);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const keys = new ProviderKeys(db, 'synthetic-mcp-vault-secret-for-test');
  const locks = new KeyedLock();
  const approvals: string[] = [];
  let allowWrite = false;

  const manager = new McpServerManager({
    db,
    keys,
    assertPrivate: () => {},
    lock: (key, work) => locks.run(key, work),
    authorizeWrite: (_owner, req) => {
      approvals.push(String(req.args.tool));
      return allowWrite
        ? { decision: 'allow', cardId: 'card-approved' }
        : { decision: 'ask', cardId: 'card-pending' };
    },
  });

  const secretToken = 'Bearer super-secret-mcp-token-999';
  const added = await manager.change('owner', {
    action: 'add',
    transport: 'remote_https',
    name: 'Billing MCP',
    url: mock.url,
    headers: [{ name: 'Authorization', value: secretToken }],
  });

  assert.equal(added.view.servers.length, 1);
  assert.deepEqual(added.view.servers[0]!.headerNames, ['Authorization']);
  assert.doesNotMatch(JSON.stringify(added.view), /super-secret-mcp-token-999/);
  assert.equal(added.view.servers[0]!.tools.length, 2);
  assert.equal(added.view.servers[0]!.tools[0]!.readOnly, true);
  assert.equal(added.view.servers[0]!.tools[1]!.readOnly, false);

  const readRes = (await manager.callTool(
    'owner',
    { server: 'Billing MCP', tool: 'get_invoice', arguments: { id: 'inv_1' } },
    {
      botIds: ['b1'],
      chatId: 'c1',
      taskId: 't1',
      rootRunId: 'r1',
      deadline: Date.now() + 60_000,
      trust: { labels: { integrity: 'trusted', confidentiality: 'private' } },
    },
  )) as { status: string; data?: unknown };
  assert.equal(readRes.status, 'ok');
  assert.equal(approvals.length, 0);
  assert.doesNotMatch(JSON.stringify(readRes), /super-secret-mcp-token-999/);
  assert.match(JSON.stringify(readRes), /\[redacted\]/);

  const writeBlocked = (await manager.callTool(
    'owner',
    { server: 'Billing MCP', tool: 'refund_invoice', arguments: { id: 'inv_1' } },
    {
      botIds: ['b1'],
      chatId: 'c1',
      taskId: 't2',
      rootRunId: 'r1',
      deadline: Date.now() + 60_000,
      trust: { labels: { integrity: 'trusted', confidentiality: 'private' } },
    },
  )) as { status: string; cardId?: string };
  assert.equal(writeBlocked.status, 'needs_owner_approval');
  assert.equal(writeBlocked.cardId, 'card-pending');
  assert.deepEqual(approvals, ['refund_invoice']);

  allowWrite = true;
  const writeAllowed = (await manager.callTool(
    'owner',
    { server: 'Billing MCP', tool: 'refund_invoice', arguments: { id: 'inv_1' } },
    {
      botIds: ['b1'],
      chatId: 'c1',
      taskId: 't2',
      rootRunId: 'r1',
      deadline: Date.now() + 60_000,
      trust: { labels: { integrity: 'trusted', confidentiality: 'private' } },
    },
  )) as { status: string };
  assert.equal(writeAllowed.status, 'ok');

  const removed = await manager.change('owner', {
    action: 'remove',
    serverId: added.view.servers[0]!.id,
  });
  assert.equal(removed.view.servers.length, 0);
});

test('stdio MCP server saves cleanly and instructs paired computer execution', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const keys = new ProviderKeys(db, 'synthetic-mcp-vault-secret-for-test');
  const locks = new KeyedLock();
  const manager = new McpServerManager({
    db,
    keys,
    assertPrivate: () => {},
    lock: (key, work) => locks.run(key, work),
  });

  const added = await manager.change('owner', {
    action: 'add',
    transport: 'stdio',
    name: 'Local Files',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'],
  });
  assert.equal(added.view.servers.length, 1);
  assert.equal(added.view.servers[0]!.transport, 'stdio');

  const callRes = (await manager.callTool(
    'owner',
    { server: 'Local Files', tool: 'list_directory' },
    {
      botIds: ['b1'],
      chatId: 'c1',
      taskId: 't3',
      rootRunId: 'r1',
      deadline: Date.now() + 60_000,
      trust: {},
    },
  )) as { status: string; command?: string };
  assert.equal(callRes.status, 'needs_computer');
  assert.equal(callRes.command, 'npx');
});
