import { QueryClient } from '@tanstack/react-query';
import { createAppRouter } from '@/app/router';
import { serveWeb, SPA_ROUTES, type WebDist } from '../../../server/http/spa.ts';

const web: WebDist = {
  index: Buffer.from('<div id="root"></div>'),
  indexEncoded: undefined,
  files: new Map(),
};
function direct(path: string) {
  const reply = { handled: false, status: 0, body: '' };
  reply.handled = serveWeb(web, 'GET', path, {
    writeHead: (status) => {
      reply.status = status;
    },
    end: (body) => {
      reply.body = String(body ?? '');
    },
  });
  return reply;
}

test('the server serves the app shell for exactly the router paths', () => {
  const router = createAppRouter(new QueryClient());
  const samples = Object.keys(router.routesByPath).map((path) => path.replace(/\$\w+/g, 'x'));
  for (const sample of samples)
    expect(direct(sample), sample).toEqual({
      handled: true,
      status: 200,
      body: '<div id="root"></div>',
    });
  for (const route of SPA_ROUTES) expect(samples.some((sample) => route.test(sample))).toBe(true);
  for (const unknown of [
    '/b',
    '/b/x/c',
    '/b/x/c/y/z',
    '/b/x/other',
    '/g',
    '/g/x/y',
    '/search/x',
    '/settings',
    '/api',
    '/api/v1/workspace',
    '/assets/gone.js',
  ])
    expect(direct(unknown), unknown).toEqual({ handled: false, status: 0, body: '' });
});
