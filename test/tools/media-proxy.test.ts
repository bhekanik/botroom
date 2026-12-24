import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMediaProxy,
  isPublicAddress,
  MAX_SCANNED_TEXT,
  mediaUrls,
} from '../../server/tools/media-proxy.ts';
import { createHttpApp } from '../../server/http/app.ts';
import { createSettingsApplications } from '../../server/application/settings-adapter.ts';
import { fakeImageHost, IMAGE_HOST } from '../support/media-fixture.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';

type MediaOptions = NonNullable<Parameters<typeof createMediaProxy>[0]>;
type Settings = Parameters<typeof createSettingsApplications>[0];
type ImageHost = Awaited<ReturnType<typeof fakeImageHost>>;
type App = Parameters<typeof createHttpApp>[0];
type Answer = { address: string; family: number };

const SECRET = 'a-test-secret-that-is-long-enough';

function proxyFor(
  host: ImageHost,
  {
    names = {},
    upstream,
  }: {
    names?: Record<string, Answer[]>;
    upstream?: MediaOptions['upstream'];
  } = {},
) {
  const lookups: string[] = [];
  const media = createMediaProxy({
    secret: SECRET,
    tls: { ca: host.cert },
    upstream,
    resolve: (name) => {
      lookups.push(name);
      if (name === IMAGE_HOST) return [{ address: '127.0.0.1', family: 4 }];
      if (Object.hasOwn(names, name)) return names[name]!;
      throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
    },
    isPublic: (address) => address === '127.0.0.1' || isPublicAddress(address),
  });
  return {
    media,
    lookups,
    get: (path: string) => {
      const url = `${host.origin}${path}`;
      return media.image(url, media.sign(url));
    },
  };
}

async function hostFor(t: TestContext) {
  const host = await fakeImageHost();
  t.after(() => host.close());
  return host;
}

test('the signature is required, and it covers the exact URL', async (t) => {
  const host = await hostFor(t);
  const { media } = proxyFor(host);
  t.after(() => media.close());
  const url = `${host.origin}/heron.png`;
  await assert.rejects(media.image(url, 'forged'), { status: 403 });
  await assert.rejects(media.image(url, undefined as unknown as string), { status: 403 });
  await assert.rejects(media.image(`${url}?x=1`, media.sign(url)), { status: 403 });
  await assert.rejects(
    media.image(
      'http://images.example.test/heron.png',
      media.sign('http://images.example.test/heron.png'),
    ),
    { status: 403 },
    'http is never fetched',
  );
  assert.equal(host.seen.length, 0);
});

test('SSRF: private literals, private DNS answers, mixed answers and redirects to private addresses are refused', async (t) => {
  const host = await hostFor(t);
  const { media, get } = proxyFor(host, {
    names: {
      'internal.example': [{ address: '10.0.0.5', family: 4 }],
      'mixed.example': [
        { address: '8.8.8.8', family: 4 },
        { address: '192.168.1.1', family: 4 },
      ],
      'v6.example': [{ address: '::ffff:127.0.0.1', family: 6 }],
    },
  });
  t.after(() => media.close());
  for (const address of ['8.8.8.8', '2606:4700:4700::1111'])
    assert.equal(isPublicAddress(address), true, address);
  for (const address of ['100.64.0.34', '172.16.0.1', '0.0.0.0', 'fe80::1', 'not-an-ip'])
    assert.equal(isPublicAddress(address), false, address);
  const signed = (url: string) => media.image(url, media.sign(url));
  for (const url of [
    'https://127.0.0.2/a.png',
    'https://[::1]/a.png',
    'https://10.0.0.1/a.png',
    'https://169.254.169.254/latest/meta-data',
    'https://[fd00::1]/a.png',
    'https://internal.example/a.png',
    'https://mixed.example/a.png',
    'https://v6.example/a.png',
    'https://192.0.2.1/a.png',
    'https://198.51.100.1/a.png',
    'https://203.0.113.5/a.png',
    'https://198.18.0.1/a.png',
    'https://192.0.0.8/a.png',
    'https://[64:ff9b::7f00:1]/a.png',
    'https://[2002:7f00:1::1]/a.png',
    'https://[2001:db8::1]/a.png',
    'https://[ff02::1]/a.png',
    'https://[fec0::1]/a.png',
  ])
    await assert.rejects(signed(url), { status: 403 }, url);
  await assert.rejects(
    get(`/redirect?to=${encodeURIComponent('https://internal.example/a.png')}`),
    { status: 403 },
    'a redirect is checked like the first hop',
  );
  await assert.rejects(
    get(`/redirect?to=${encodeURIComponent('http://images.example.test/heron.png')}`),
    { status: 400 },
    'a redirect may not drop to http',
  );
  assert.equal(
    (await get(`/redirect?to=${encodeURIComponent(`${host.origin}/heron.png`)}`)).type,
    'image/png',
  );
});

test('DNS rebinding: the connection goes to the address that was checked, resolved once per connection', async (t) => {
  const host = await hostFor(t);
  let calls = 0;
  const media = createMediaProxy({
    secret: SECRET,
    tls: { ca: host.cert },
    isPublic: (address) => address === '127.0.0.1' || isPublicAddress(address),
    resolve: () =>
      calls++ === 0 ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '10.0.0.9', family: 4 }],
  });
  t.after(() => media.close());
  const url = `${host.origin}/heron.png`;
  assert.equal((await media.image(url, media.sign(url))).type, 'image/png');
  assert.equal(calls, 1, 'one lookup, and the connection used its answer');
  const other = `${host.origin.replace(IMAGE_HOST, 'rebind.example')}/heron.png`;
  await assert.rejects(media.image(other, media.sign(other)), { status: 403 });
});

test('only PNG, JPEG, WebP, GIF and AVIF whose bytes match: SVG, HTML and a lying Content-Type are refused', async (t) => {
  const host = await hostFor(t);
  const { media, get } = proxyFor(host);
  t.after(() => media.close());
  await assert.rejects(get('/svg'), { status: 415 });
  await assert.rejects(get('/html-as-png'), { status: 415 });
});

test('the image and favicon routes serve signed bytes sandboxed and never forward the viewer cookie', async (t) => {
  const host = await fakeImageHost({ faviconMode: 'ico' });
  t.after(() => host.close());
  const { media } = proxyFor(host, {
    upstream: (href) => href.replace(`https://${IMAGE_HOST}/`, `${host.origin}/`),
  });
  t.after(() => media.close());
  const settings = createSettingsApplications({
    runtime: fake<Settings['runtime']>({ media }),
    privacy: null as unknown as Settings['privacy'],
    assertPrincipal: async () => {},
    trustOf: () => fake<ReturnType<Settings['trustOf']>>({}),
  });
  const app = createHttpApp(
    fake<App>({ position: (() => undefined) as unknown as App['position'], ...settings }),
  );
  const get = (path: string, query: Record<string, string>) =>
    app.fetch(
      new Request(`http://localhost/api/v1/media/${path}?${new URLSearchParams(query)}`, {
        headers: {
          cookie: 'botroom_session=secret',
          referer: 'http://localhost/private-conversation',
          authorization: 'Bearer private-viewer-token',
          'x-forwarded-for': '192.0.2.4',
          origin: 'http://localhost',
        },
      }),
      { principal: { account: 'owner', accountId: 'owner', context: 'owner' } },
    );
  const url = `${host.origin}/heron.png`;
  for (const [response, type] of [
    [await get('image', { u: url, s: media.sign(url) }), 'image/png'],
    [await get('favicon', { h: IMAGE_HOST, s: media.signFavicon(IMAGE_HOST) }), 'image/x-icon'],
  ] as const) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), type);
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    if (type === 'image/png') {
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG');
    }
  }
  for (const request of host.seen)
    for (const name of ['cookie', 'referer', 'authorization', 'x-forwarded-for', 'origin'])
      assert.equal(request.headers[name], undefined, `${request.url}: ${name}`);
  assert.equal(
    host.seen.find((request) => request.url === '/heron.png')?.headers['user-agent'],
    'Botroom image proxy',
  );
});

test('mediaUrls scans a capped prefix: a pathological 1 MB text returns fast and normal messages keep their media (R5-P6)', () => {
  const normal = 'Look: ![chart](https://example.com/a.png) and https://youtu.be/dQw4w9WgXcQ';
  assert.equal(mediaUrls(normal).size, 2);
  const pathological = '![a'.repeat(350_000);
  const started = process.threadCpuUsage();
  assert.equal(mediaUrls(pathological).size, 0);
  const spent = process.threadCpuUsage(started);
  assert.ok((spent.user + spent.system) / 1000 < 500, 'bounded work on a 1 MB string');
  assert.equal(
    mediaUrls(' '.repeat(MAX_SCANNED_TEXT) + normal).size,
    0,
    'media past the cap is ignored',
  );
});

test('favicons: a signed host’s icon is fetched; forged, private-host and SVG icons are refused; signatures are domain-separated', async (t) => {
  const rewrite = (origin: string) => (href: string) =>
    href.replace(`https://${IMAGE_HOST}/`, `${origin}/`);
  const icoHost = await fakeImageHost({ faviconMode: 'ico' });
  t.after(() => icoHost.close());
  const { media: icoMedia } = proxyFor(icoHost, { upstream: rewrite(icoHost.origin) });
  t.after(() => icoMedia.close());
  const sig = icoMedia.signFavicon(IMAGE_HOST);
  const icon = await icoMedia.favicon(IMAGE_HOST, sig);
  assert.equal(icon.type, 'image/x-icon');
  assert.notEqual(
    sig,
    icoMedia.sign(`https://${IMAGE_HOST}/favicon.ico`),
    'favicon signatures are domain-separated',
  );
  await assert.rejects(icoMedia.favicon(IMAGE_HOST, 'forged'), { status: 403 });
  await assert.rejects(icoMedia.favicon('127.0.0.1', icoMedia.signFavicon('127.0.0.1')), {
    status: 403,
  });

  const svgHost = await fakeImageHost({ faviconMode: 'svg' });
  t.after(() => svgHost.close());
  const { media: svgMedia } = proxyFor(svgHost, { upstream: rewrite(svgHost.origin) });
  t.after(() => svgMedia.close());
  await assert.rejects(svgMedia.favicon(IMAGE_HOST, svgMedia.signFavicon(IMAGE_HOST)), {
    status: 404,
  });
});
