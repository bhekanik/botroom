import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build, type BuildOptions } from 'esbuild';

const root = join(import.meta.dirname, '..');
const out = join(root, 'dist/app');
const web = join(root, '../web/public/icons');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'pages'), { recursive: true });

const shared: BuildOptions = {
  bundle: true,
  external: ['electron'],
  logLevel: 'warning',
  target: 'es2023',
};
await Promise.all([
  build({
    ...shared,
    entryPoints: [join(root, 'src/main.ts')],
    outfile: join(out, 'main.js'),
    platform: 'node',
    format: 'esm',
  }),
  build({
    ...shared,
    entryPoints: [join(root, 'src/preload.ts')],
    outfile: join(out, 'preload.cjs'),
    platform: 'browser',
    format: 'cjs',
  }),
  build({
    ...shared,
    entryPoints: [join(root, 'pages/settings.ts'), join(root, 'pages/unreachable.ts')],
    outdir: join(out, 'pages'),
    platform: 'browser',
    format: 'esm',
  }),
]);

for (const name of ['settings.html', 'unreachable.html', 'style.css'])
  cpSync(join(root, 'pages', name), join(out, 'pages', name));
cpSync(
  join(root, 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'),
  join(out, 'pages/geist.woff2'),
);
cpSync(join(web, 'icon-192.png'), join(out, 'pages/icon.png'));
cpSync(join(web, 'icon-512.png'), join(out, 'icon.png'));
for (const name of ['tray.png', 'tray-waiting.png'])
  cpSync(join(root, 'assets', name), join(out, name));
