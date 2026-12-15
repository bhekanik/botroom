import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './forget-stranded-computers.ts';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`forget-stranded-computers: ${error.message}`);
    process.exitCode = 1;
  });
}
