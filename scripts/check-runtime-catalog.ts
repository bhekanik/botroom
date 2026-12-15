import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { z } from 'zod';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const reference = z.string().min(1);
const catalog = z
  .object({
    source: z.object({ commit: reference }),
    rows: z.array(
      z.object({
        method: reference,
        path: reference,
        input_schema_ref: reference,
        query_schema_ref: reference,
        body_limit_ref: reference,
        identity_permission_ref: reference,
        effect: reference,
        revision_idempotency_ref: reference,
        status_representation_ref: reference,
        application_owner: reference,
        release_slice: reference,
        status: z.enum(['v1', 'retired', 'platform']),
      }),
    ),
  })
  .parse(JSON.parse(read('docs/runtime-services/operation-catalog.json')));
const rows = new Set(catalog.rows.map((row) => `${row.method} ${row.path}`));
if (rows.size !== catalog.rows.length) throw new Error('Duplicate method/path in runtime catalog.');
const paths = new Set(catalog.rows.map((row) => row.path.split('?')[0]));
const prefixes = new Set(['/api/', '/api/v1/', '/api/auth', '/api/auth/', '/api/access/']);
const missing = [];
for (const file of [
  'server/entry/index.ts',
  'server/http/request-listener.ts',
  'server/access/accounts.ts',
  'server/policy/policy.ts',
]) {
  const source = read(file);
  for (const match of source.matchAll(/(['"])(\/api\/[^'"\s]*)\1/g)) {
    const path = match[2];
    if (!path) throw new Error('Expected a path capture.');
    if (!paths.has(path) && !prefixes.has(path)) missing.push(`${file}: ${path}`);
  }
  for (const match of source.matchAll(
    /req\.method === '(GET|POST)' && url\.pathname === '([^']+)'/g,
  )) {
    if (!rows.has(`${match[1]} ${match[2]}`)) missing.push(`${file}: ${match[1]} ${match[2]}`);
  }
}
const httpRouters = readdirSync(resolve(root, 'server/http'))
  .filter((name) => /\.(?:ts|mjs)$/.test(name))
  .map((name) => ({ file: `server/http/${name}`, text: read(`server/http/${name}`) }));
for (const { file, text } of httpRouters) {
  for (const match of text.matchAll(
    /\bapp\.(get|post|put|patch|delete|options|head)\((['"])(\/api\/[^'"]+)\2/g,
  )) {
    const path = match[3]?.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, '{$1}');
    if (!path || !rows.has(`${match[1]?.toUpperCase()} ${path}`))
      missing.push(`${file}: ${match[1]} ${path}`);
  }
  if (file === 'server/http/surface-routes.ts')
    for (const match of text.matchAll(/\b(read|write)\((['"])(\/api\/[^'"]+)\2/g)) {
      const method = match[1] === 'read' ? 'GET' : 'POST';
      const path = match[3]?.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, '{$1}');
      if (!path || !rows.has(`${method} ${path}`)) missing.push(`${file}: ${method} ${path}`);
    }
}
if (missing.length)
  throw new Error(`Unclassified HTTP paths:\n${[...new Set(missing)].join('\n')}`);
const statusProblems: string[] = [];
for (const row of catalog.rows) {
  const onV1 = row.path.startsWith('/api/v1/');
  if (onV1 !== (row.status === 'v1'))
    statusProblems.push(`${row.method} ${row.path} is ${row.status}; only /api/v1 rows are v1`);
  if (row.status === 'platform' && !/^platform: \S.{20,}/.test(row.application_owner))
    statusProblems.push(
      `${row.method} ${row.path} is platform but its application_owner gives no reason`,
    );
}
const routers = [
  { file: 'server/entry/index.ts', text: read('server/entry/http-server.ts') },
  ...httpRouters,
];
for (const row of catalog.rows.filter((row) => row.status === 'retired')) {
  for (const { file, text } of routers)
    if (text.includes(`'${row.path}'`) || text.includes(`"${row.path}"`))
      statusProblems.push(`${row.method} ${row.path} is retired but ${file} still names it`);
}
if (statusProblems.length)
  throw new Error(`Catalog status problems:\n${statusProblems.join('\n')}`);
const count = (status: string) => catalog.rows.filter((row) => row.status === status).length;
console.log(
  `Catalog covers ${rows.size} classified method/path/channel rows (${count('v1')} v1, ${count('retired')} retired, ${count('platform')} platform); schemas/statuses reference source ${catalog.source.commit}.`,
);

const outbound = z
  .object({
    families: z.array(z.object({ sourceFiles: z.array(reference) })),
    dispatchSites: z.array(z.object({ source: reference, call: reference })),
    internalDispatchSites: z.array(z.object({ source: reference, call: reference })).default([]),
  })
  .parse(JSON.parse(read('docs/runtime-services/outbound-catalog.json')));
const classified = new Set(outbound.families.flatMap((family) => family.sourceFiles));
const dispatches = new Set(outbound.dispatchSites.map((site) => `${site.source}:${site.call}`));
const internalDispatches = new Set(
  outbound.internalDispatchSites.map((site) => `${site.source}:${site.call}`),
);
for (const site of outbound.internalDispatchSites) {
  if (
    !read(site.source)
      .split('\n')
      .some((line) => line.trim() === site.call)
  )
    throw new Error(`Stale internal adapter dispatch: ${site.source}:${site.call}`);
}
const networkCall =
  /\b(?:fetchImpl|undiciFetch|fetchVia|fetch)\s*\(|(?:ctx|this|manager|provider)\.call\(|\.fetch\(|\.streamSimple\(|\.sendNotification\(|\bDesktop\.(?:create|connect|getInfo|list|pause|setTimeout|createSnapshot|listSnapshots)\(/;
const excluded = new Set([
  'node_modules',
  'web',
  'test',
  'scripts',
  'ops',
  'evals',
  'docs',
  'evidence',
]);
function checkDirectory(directory: string): void {
  for (const entry of readdirSync(resolve(root, directory), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || excluded.has(entry.name)) continue;
    const file = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      checkDirectory(file);
      continue;
    }
    if (!entry.isFile() || !/\.(mjs|ts)$/.test(entry.name)) continue;
    for (const line of read(file).split('\n')) {
      const call = line.trim();
      if (call.startsWith('//') || !networkCall.test(call)) continue;
      if (internalDispatches.has(`${file}:${call}`)) continue;
      if (!classified.has(file) || !dispatches.has(`${file}:${call}`))
        throw new Error(`Unclassified outbound call in ${file}: ${call}`);
    }
  }
}
checkDirectory('');
console.log(
  `Outbound catalog covers ${outbound.families.length} classified families; new direct dispatch sites require review. SDK/CLI internal traffic and Q7 exceptions remain separate.`,
);
