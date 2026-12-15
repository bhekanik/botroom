import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './import-grok-setup.ts';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    () => process.exit(process.exitCode ?? 0),
    (error) => {
      console.error(`import-grok-setup: ${error.message}`);
      process.exit(1);
    },
  );
}
