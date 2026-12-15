import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [source, target] = process.argv.slice(2);
if (!source || !target) {
  console.error('usage: snapshot.mjs <source> <target>');
  process.exit(2);
}
if (existsSync(target)) {
  console.error(`refusing to overwrite ${target}`);
  process.exit(2);
}
const db = new DatabaseSync(source, { readOnly: true });
try {
  db.prepare('VACUUM INTO ?').run(target);
} finally {
  db.close();
}
