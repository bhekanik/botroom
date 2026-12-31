import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { protocol } from 'electron';
import { PAGE_ORIGIN } from './bridge.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const pageUrl = (name: 'settings' | 'unreachable') => `${PAGE_ORIGIN}/${name}.html`;

export function registerPageScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: new URL(PAGE_ORIGIN).protocol.slice(0, -1),
      privileges: { standard: true, secure: true },
    },
  ]);
}

export function servePages(folder: string) {
  protocol.handle(new URL(PAGE_ORIGIN).protocol.slice(0, -1), async (request) => {
    const url = new URL(request.url);
    const name = url.pathname.slice(1);
    const type = TYPES[extname(name)];
    if (url.host !== 'app' || !type || !/^[\w-]+\.\w+$/.test(name))
      return new Response(null, { status: 404 });
    try {
      return new Response(await readFile(join(folder, name)), {
        headers: { 'content-type': type, 'content-security-policy': POLICY },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
