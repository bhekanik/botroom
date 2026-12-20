import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const email = process.env.BOTROOM_PUBLIC_SUPPORT_EMAIL;
if (!email || !/^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)) {
  throw new Error('Set BOTROOM_PUBLIC_SUPPORT_EMAIL to the address to publish on the site.');
}
const output = process.argv[2];
if (!output) throw new Error('Choose a new directory for the public site.');
const source = resolve(import.meta.dirname, '../site');
mkdirSync(output);
cpSync(source, output, { recursive: true, filter: (file) => !basename(file).startsWith('.') });
for (const path of ['support.html', 'privacy.html']) {
  const page = join(output, path);
  const html = readFileSync(page, 'utf8');
  const link = /<a\s+data-support\s+href="[^"]+"\s*>[^<]+<\/a\s*>/g;
  if (html.match(link)?.length !== 1) throw new Error('Missing or duplicate contact in ' + path);
  writeFileSync(page, html.replace(link, '<a href="mailto:' + email + '">' + email + '</a>'));
}
