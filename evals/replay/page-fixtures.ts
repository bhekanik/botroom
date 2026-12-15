import type { createRuntime } from '../../server/runtime/index.ts';
import type { WebReadFixture } from './cases.ts';

type PageRuntime = Pick<Awaited<ReturnType<typeof createRuntime>>, 'pages'>;

export function lifecyclePageReads(
  base: WebReadFixture,
  runtime: () => PageRuntime | undefined,
): WebReadFixture {
  return {
    ...base,
    async fetchImpl(input) {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname !== 'botroom.example') return base.fetchImpl(input);
      if (url.origin !== 'https://botroom.example' || url.username || url.password)
        return new Response('Page not found.', { status: 404 });
      const id = /^\/p\/([0-9a-f]{32})\/$/.exec(url.pathname)?.[1];
      const pages = runtime()?.pages;
      if (!id || url.search || url.hash || !pages)
        return new Response('Page not found.', { status: 404 });
      const row = pages.row(id);
      if (!row || row.removed !== null || (row.expiresAt !== null && row.expiresAt <= Date.now()))
        return new Response('Page not found.', { status: 404 });
      const allowed = pages.mayOpen(row, 'owner');
      if (row.account !== 'owner' || !allowed)
        return new Response('Page is not available to this owner.', { status: 403 });
      const file = await pages.readFile(row.id, row.currentVersion, 'index.html');
      if (!file) return new Response('Page not found.', { status: 404 });
      return new Response(Uint8Array.from(file.bytes), { headers: { 'content-type': file.type } });
    },
  };
}
