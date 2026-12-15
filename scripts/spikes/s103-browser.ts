import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const webRequire = createRequire(new URL('../../web/package.json', import.meta.url));
const { build } = await import(pathToFileURL(webRequire.resolve('vite')).href);
const result = await build({
  configFile: false,
  root: fileURLToPath(new URL('../../web', import.meta.url)),
  logLevel: 'warn',
  build: {
    write: false,
    minify: false,
    lib: {
      entry: fileURLToPath(new URL('../../server/work/work-items.machine.ts', import.meta.url)),
      formats: ['es'],
    },
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((bundle) => bundle.output);
const entry = outputs.find((output) => output.type === 'chunk' && output.isEntry);
assert.ok(entry, 'Vite must produce an ESM entry.');
assert.deepEqual(entry.imports, [], 'The browser entry must bundle its dependencies.');
const { decideWorkItem } = await import(
  `data:text/javascript;base64,${Buffer.from(entry.code).toString('base64')}`
);
const opened = decideWorkItem(null, { type: 'open', nextActionAt: null });
assert.equal(opened.disposition, 'applied');
assert.equal(opened.status, 'open');
const closed = decideWorkItem(
  { ...opened, closed: null },
  { type: 'close', expectedRevision: 1, status: 'done', hasEvidence: true },
);
assert.equal(closed.status, 'done');
assert.deepEqual(closed.effects, [{ type: 'item.closed' }]);
console.log(
  'PASS: installed Vite bundles XState and the typed reference as standalone ESM; pure transitions retain their effects.',
);
