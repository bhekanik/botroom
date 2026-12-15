import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './agent.ts';

export * from './agent.ts';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Worker stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
