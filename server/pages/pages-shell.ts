import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

type ShellFile = { body: Buffer; type: string };
export type BuiltShell = { template: string | null; files: Map<string, ShellFile> };
export type ShellData = {
  title: string;
  scriptsOff: boolean;
  frame: string;
  [key: string]: unknown;
};

const FONT = "'Geist Variable', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
const escapeHtml = (value: unknown) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const jsonIn = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

export const SHELL_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
};

const BASE_CSS = `:root{color-scheme:light dark;--bg:#ffffff;--fg:#18181b;--muted:#66666e;--border:#e4e4e7;--card:#fafaf9}
@media (prefers-color-scheme:dark){:root{--bg:#1b1b1f;--fg:#ededef;--muted:#9b9ba4;--border:#2e2e33;--card:#0f0f11}}
html,body{height:100%;margin:0}body{background:var(--bg);color:var(--fg);font:14px/1.4 ${FONT}}`;

export function noticeDocument(message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Botroom</title><style>${BASE_CSS}main{max-width:30rem;margin:18vh auto 0;padding:0 1.25rem}p{font-size:1.05rem;color:var(--fg)}</style></head><body><main><p>${escapeHtml(message)}</p></main></body></html>`;
}
export const NOTICE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function handoffDocument(url: string, nonce: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${escapeHtml(url)}"><title>Botroom</title><style nonce="${nonce}">${BASE_CSS}main{max-width:30rem;margin:18vh auto 0;padding:0 1.25rem}a{color:inherit}</style></head><body><main><p>Opening this page. <a href="${escapeHtml(url)}">Continue</a></p></main><script nonce="${nonce}">location.replace(${jsonIn(url)});</script></body></html>`;
}
export const HANDOFF_CSP = (nonce: string) =>
  `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
};

export function loadShell(
  dist: string = new URL('../../web/dist/', import.meta.url).pathname,
): BuiltShell {
  const page = join(dist, 'pages-shell.html');
  const template = existsSync(page) ? readFileSync(page, 'utf8') : null;
  if (template !== null && !template.includes(ROOT))
    throw new Error(
      'web/dist/pages-shell.html has no #root: rebuild it with `npm run build` in web/.',
    );
  const files = new Map<string, ShellFile>();
  if (template !== null && existsSync(join(dist, '_s'))) {
    for (const name of readdirSync(join(dist, '_s'))) {
      const type = TYPES[extname(name)];
      if (type && /^[A-Za-z0-9._-]+$/.test(name))
        files.set(name, { body: readFileSync(join(dist, '_s', name)), type });
    }
  }
  return { template, files };
}

const ROOT = '<div id="root"></div>';
const FRAME_ALLOW =
  "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; usb 'none'; clipboard-read 'none'; clipboard-write 'none'";

export function shellDocument(template: string, data: ShellData): string {
  const frame = `<iframe id="frame" title="${escapeHtml(data.title)}" sandbox="${data.scriptsOff ? '' : 'allow-scripts'}" referrerpolicy="no-referrer" allow="${FRAME_ALLOW}" data-src="${escapeHtml(data.frame)}"></iframe>`;
  return template
    .replace('<title>Page</title>', () => `<title>${escapeHtml(data.title)} · Botroom</title>`)
    .replace(
      ROOT,
      () => `${ROOT}${frame}<script type="application/json" id="d">${jsonIn(data)}</script>`,
    );
}
