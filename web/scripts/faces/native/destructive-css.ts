import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export default readFileSync(
  fileURLToPath(new URL('../../../src/destructive.css', import.meta.url)),
  'utf8',
);
