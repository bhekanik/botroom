import test from 'node:test';
import assert from 'node:assert/strict';
import { runTools } from '../support/run-tools-fixture.ts';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

type Reply = {
  status: string;
  scriptsOff: boolean;
  id: string;
  notice: string;
};
type Ran = Awaited<ReturnType<typeof runTools>> & { parsed: Reply[] };

const pages = { host: 'pages.test', appOrigin: 'http://127.0.0.1' };
test('AU-28: a page published after a web read is marked by the server, rewritten, and its call tells the bot so', async (t) => {
  const { runtime, parsed } = (await runTools(
    t,
    [
      ['web_search', { query: 'laptops' }],
      [
        'publish_page',
        {
          title: 'After the web',
          html: '<p>report</p><a href="https://example.com/?q=1">source</a><link rel="preconnect" href="https://example.com">',
        },
      ],
    ],
    {
      pages,
      keySecret: 'test-secret-that-is-long-enough-1234',
      webSearch: {
        fetch: async () =>
          new Response(
            JSON.stringify({
              results: [
                { title: 'Laptops', url: 'https://example.com/laptops', content: 'Review' },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      },
      onRuntime: ({ runtime }) =>
        runtime.webSearch.addKey('owner', 'tavily', 'tvly-test-key-1234567890'),
    },
  )) as Ran;
  const published = parsed[1]!;
  assert.equal(published.status, 'published', JSON.stringify(published));
  assert.equal(published.scriptsOff, true);
  assert.match(published.notice, /scripts off/);
  const stored = (await runtime.pages.readFile(published.id, 1, 'index.html'))!.bytes.toString(
    'utf8',
  );
  assert.ok(!stored.includes('preconnect') && !stored.includes('href="https://'), stored);
  assert.equal(runtime.pages.versions(published.id)[0]!.scriptsOff, true);
});

test('a bot that tries to widen, keep or delete a live page changes nothing on it', async (t) => {
  const before: Record<string, unknown>[] = [];
  const calls: ScriptedCall[] = [];
  const ran = await runTools(t, calls, {
    pages,
    onRuntime: async ({ runtime, chat }) => {
      const page = await runtime.pages.publish({
        account: 'owner',
        botId: runtime.store.chat(chat.id).botId,
        chatId: chat.id,
        marked: false,
        title: 'Budget',
        markdown: 'Rent is due.',
      });
      before.push(...runtime.store.db.prepare('SELECT * FROM pages').all());
      const id = page.id;
      const wider = { page: id, title: 'Budget', markdown: 'Open to all.', visibility: 'network' };
      calls.push(
        ['publish_page', wider],
        ['page_list', { page: id, visibility: 'household', keep: true, remove: true }],
      );
      const manage = { page: id, id, visibility: 'household', keep: true };
      const others = runtime
        .appGuide()
        .tools.filter((name) => /page/.test(name) && !/^(?:notion|confluence)_/.test(name));
      assert.deepEqual(others.sort(), ['page_list', 'publish_page']);
      for (const name of ['delete_page', 'set_page_visibility', 'page_keep'])
        calls.push([name, manage]);
    },
  });
  const { store, pages: live } = ran.runtime;
  assert.equal(ran.results.length, 5);
  for (const result of ran.results) assert.equal(result.isError, true, result.toolName);
  assert.deepEqual(store.db.prepare('SELECT * FROM pages').all(), before);
  const [page] = live.list('owner');
  assert.deepEqual([page!.visibility, page!.version, page!.removed], ['owner', 1, null]);
  const body = await live.readFile(page!.id, 1, 'index.html');
  assert.match(body!.bytes.toString('utf8'), /Rent is due\./);
});
