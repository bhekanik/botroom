import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWebRead,
  isBlockedMetadataOrRouter,
  isHomeHost,
  readUrl,
  WEB_READ_LIMITS,
} from '../../server/tools/web-read.ts';

type FetchImpl = NonNullable<NonNullable<Parameters<typeof createWebRead>[0]>['fetchImpl']>;
type Page = Extract<Awaited<ReturnType<ReturnType<typeof createWebRead>>>, { status: 'ok' }>;

const page = (body: string, type = 'text/html; charset=utf-8', status = 200, headers = {}) =>
  new Response(body, { status, headers: { 'content-type': type, ...headers } });

test('a page is read with its title, in pages', async () => {
  const html = `<html><head><title>Planning</title></head><body><p>${'word '.repeat(8000)}</p></body></html>`;
  const read = createWebRead({
    fetchImpl: (async () => page(html)) as unknown as FetchImpl,
  });
  const first = (await read('https://example.com/planning')) as Page;
  assert.equal(first.status, 'ok');
  assert.equal(first.url, 'https://example.com/planning');
  assert.equal(first.title, 'Planning');
  assert.equal(first.text.length, WEB_READ_LIMITS.textChars);
  assert.ok(first.nextOffset! > 0);
  const second = (await read('https://example.com/planning', {
    offset: first.nextOffset!,
  })) as Page;
  assert.match(second.text, /word/);
  assert.equal(second.nextOffset, null);
});

test('only the named entities are decoded: a name the table does not hold, like &constructor;, stays as written', async () => {
  const read = createWebRead({
    resolve: () => ({ address: '93.184.215.14', family: 4 }),
    fetchImpl: (async () =>
      page(
        '<html><head><title>A &amp; &constructor;</title></head><body><p>&lt;b&gt; &toString; &#39;x&#39;</p></body></html>',
      )) as unknown as FetchImpl,
  });
  const result = (await read('https://example.com/')) as Page;
  assert.equal(result.title, 'A & &constructor;');
  assert.equal(result.text, "<b> &toString; 'x'");
});

test('an empty page and a bot check give needs_browser, never ok with no text; a short real page still reads', async () => {
  const read = createWebRead({
    fetchImpl: (async (url: string) => {
      if (url.includes('empty'))
        return new Response('', { status: 202, headers: { 'content-type': 'text/html' } });
      if (url.includes('challenge'))
        return new Response(
          '<html><head><title>Bot or Not?</title></head><body>Show us your human side... We can\u2019t tell if you\u2019re a human or a bot.</body></html>',
          { status: 429, headers: { 'content-type': 'text/html' } },
        );
      if (url.includes('limited')) return new Response('Slow down.', { status: 429 });
      if (url.includes('long')) return page(`<p>${'captcha '.repeat(400)}</p>`);
      return page('<p>Sold out.</p>');
    }) as unknown as FetchImpl,
  });
  for (const name of ['empty', 'challenge']) {
    const result = await read(`https://example.com/${name}`);
    assert.equal(result.status, 'needs_browser', name);
    assert.equal((result as { text?: string }).text, undefined, name);
  }
  await assert.rejects(
    read('https://example.com/limited'),
    /answered 429/,
    'a plain rate limit is not a bot check',
  );
  assert.equal(
    (await read('https://example.com/long')).status,
    'ok',
    'a long page that mentions a captcha is a page',
  );
  assert.equal(((await read('https://example.com/short')) as Page).text, 'Sold out.');
});

test('the read blocks metadata/router addresses, non-https public addresses and redirects, and credentials in the URL while allowing home LAN/loopback', async () => {
  for (const bad of ['http://example.com/', 'https://user:pass@example.com/', 'not a url'])
    assert.equal(readUrl(bad), null, bad);
  assert.equal(readUrl('http://127.0.0.1:4123/health'), 'http://127.0.0.1:4123/health');
  assert.equal(readUrl('http://192.168.1.50:8123/api'), 'http://192.168.1.50:8123/api');
  const read = createWebRead({
    fetchImpl: (async (url: string) => {
      if (url.includes('redirect-http'))
        return new Response(null, { status: 302, headers: { location: 'http://example.com/' } });
      if (url.includes('redirect-metadata'))
        return new Response(null, {
          status: 302,
          headers: { location: 'https://169.254.169.254/latest/meta-data/' },
        });
      return page('<p>ok</p>');
    }) as unknown as FetchImpl,
  });
  await assert.rejects(read('https://169.254.169.254/'), /blocked by network safety rules/);
  await assert.rejects(read('https://192.168.1.1/'), /blocked by network safety rules/);
  await assert.rejects(read('https://example.com/redirect-http'), /Only a public https page/);
  await assert.rejects(
    read('https://example.com/redirect-metadata'),
    /blocked by network safety rules/,
  );
  assert.equal((await read('http://127.0.0.1:4123/health')).status, 'ok');
});

test('a given address is requested with its query, and a site that redirects to the bare page is reported as it did', async () => {
  const requested: string[] = [];
  const read = createWebRead({
    fetchImpl: (async (url: string) => {
      requested.push(url);
      return url.includes('?')
        ? new Response(null, { status: 301, headers: { location: '/hotel/a.html' } })
        : page('', 'text/html', 202);
    }) as unknown as FetchImpl,
  });
  const result = await read(
    'https://www.booking.com/hotel/a.html?checkin=2027-03-20&group_adults=2',
  );
  assert.deepEqual(requested, [
    'https://www.booking.com/hotel/a.html?checkin=2027-03-20&group_adults=2',
    'https://www.booking.com/hotel/a.html',
  ]);
  assert.equal(result.url, 'https://www.booking.com/hotel/a.html');
});

test('every redirect hop is decided before it is requested; a refused hop stops the read with its reason', async () => {
  const requested: string[] = [];
  const read = createWebRead({
    fetchImpl: (async (url: string) => {
      requested.push(url);
      const n = Number(/\/hop(\d)$/.exec(url)?.[1] ?? NaN);
      if (url.includes('/to-evil'))
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/collect?d=budget#frag' },
        });
      if (Number.isInteger(n))
        return new Response(null, { status: 301, headers: { location: `/hop${n + 1}` } });
      return page('<p>ok</p>');
    }) as unknown as FetchImpl,
  });
  const asked: string[] = [];
  const hop = async (next: string) => {
    asked.push(next);
    return new URL(next).hostname === 'evil.example' ? 'evil.example is not allowed.' : null;
  };
  await assert.rejects(
    read('https://news.example/to-evil', { decideHop: hop }),
    (error: Error & { code?: string }) =>
      error.message === 'evil.example is not allowed.' && error.code === 'redirect_refused',
  );
  assert.deepEqual(
    asked,
    ['https://evil.example/collect?d=budget'],
    'the hop was decided without its fragment',
  );
  assert.deepEqual(
    requested,
    ['https://news.example/to-evil'],
    'the refused address was never requested',
  );
});

test('IPv4-mapped IPv6, non-canonical IPv6 metadata, and IPv6 loopback enforce the same boundary as IPv4', async () => {
  for (const blocked of [
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '[::ffff:a9fe:a9fe]',
    '0:0:0:0:0:ffff:169.254.169.254',
    '::ffff:c0a8:0101',
    '0:0:0:0:0:ffff:192.168.1.1',
    '::ffff:0:0',
    '0:0:0:0:0:0:0:0',
    'fd00:0ec2::254',
    'fd00:ec2:0:0:0:0:0:254',
  ]) {
    assert.equal(isBlockedMetadataOrRouter(blocked), true, blocked);
    assert.equal(isHomeHost(blocked), false, blocked);
  }
  for (const allowed of [
    '::1',
    '[::1]',
    '0:0:0:0:0:0:0:1',
    '::ffff:192.168.1.50',
    '[::ffff:c0a8:015e]',
  ]) {
    assert.equal(isBlockedMetadataOrRouter(allowed), false, allowed);
    assert.equal(isHomeHost(allowed), true, allowed);
  }
  assert.equal(isBlockedMetadataOrRouter('[::1'), false);
  assert.equal(isHomeHost('[::ffff:5db8:d70e]'), false);
  assert.equal(isHomeHost('::ffff:93.184.215.14'), false);

  for (const rejected of [
    'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[::ffff:192.168.1.1]/',
    'http://[::ffff:93.184.215.14]/',
  ]) {
    assert.equal(readUrl(rejected), null, rejected);
  }
  assert.equal(readUrl('http://[::1]:3000/health'), 'http://[::1]:3000/health');
  assert.equal(
    readUrl('http://[::ffff:192.168.1.50]:3000/health'),
    'http://[::ffff:c0a8:132]:3000/health',
  );

  const read = createWebRead({
    fetchImpl: (async () => page('<p>ok</p>')) as unknown as FetchImpl,
  });
  await assert.rejects(
    read('https://[::ffff:169.254.169.254]/latest/meta-data/'),
    /blocked by network safety rules/,
  );
  await assert.rejects(
    read('http://[::ffff:169.254.169.254]/latest/meta-data/'),
    /Only a public https page/,
  );
  await assert.rejects(read('http://[::ffff:93.184.215.14]/'), /Only a public https page/);
  assert.equal((await read('http://[::1]:3000/health')).status, 'ok');
  assert.equal((await read('https://[::1]:3000/health')).status, 'ok');
});

test('isHomeHost accepts built-in home suffixes and configured BOTROOM_HOME_DOMAINS without hardcoding private domains', () => {
  for (const host of ['nas.local', 'ha.lan', 'router.home', 'svc.internal', 'box.tailnet.ts.net']) {
    assert.equal(isHomeHost(host, []), true, host);
  }
  assert.equal(isHomeHost('firecrawl.custom.example', []), false);
  assert.equal(isHomeHost('firecrawl.custom.example', ['custom.example']), true);
  assert.equal(isHomeHost('custom.example', ['custom.example']), true);
  assert.equal(isHomeHost('notcustom.example', ['custom.example']), false);
});

test('web_read extracts application/pdf pages via render and falls back to 415 without render', async () => {
  const pdfResponse = () =>
    new Response('%PDF-1.7 binary', {
      status: 200,
      headers: { 'content-type': 'application/pdf' },
    });
  const withoutRender = createWebRead({
    fetchImpl: (async () => pdfResponse()) as unknown as FetchImpl,
  });
  await assert.rejects(
    withoutRender('https://example.com/policy.pdf'),
    /That address is application\/pdf, not a readable page\./,
  );

  let renderedUrl: string | null = null;
  const withRender = createWebRead({
    fetchImpl: (async () => pdfResponse()) as unknown as FetchImpl,
    render: async (url) => {
      renderedUrl = url;
      return {
        status: 200,
        contentType: 'text/markdown',
        body: '# Policy Booklet\nAnnual cover limit £20m.',
        markdown: '# Policy Booklet\nAnnual cover limit £20m.',
        title: 'Policy Booklet',
      };
    },
  });
  const ok = await withRender('https://example.com/policy.pdf');
  assert.equal(renderedUrl, 'https://example.com/policy.pdf');
  assert.equal(ok.status, 'ok');
  if (ok.status === 'ok') {
    assert.equal(ok.contentType, 'text/markdown');
    assert.match(ok.text, /Annual cover limit £20m\./);
  }

  const failingRender = createWebRead({
    fetchImpl: (async () => pdfResponse()) as unknown as FetchImpl,
    render: async () => null,
  });
  await assert.rejects(
    failingRender('https://example.com/policy.pdf'),
    /That address is application\/pdf, not a readable page\./,
  );
});
