import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const CONTRACTS = join(import.meta.dirname, '../../contracts/generated');
const CONTRACT_FILES = ['api-types.generated.ts', 'client.generated.mjs'];

export function contractVersion(): Plugin {
  return {
    name: 'botroom-contract-version',
    config() {
      const hash = createHash('sha256');
      for (const file of CONTRACT_FILES) hash.update(readFileSync(join(CONTRACTS, file)));
      return {
        define: {
          'import.meta.env.VITE_CONTRACT_VERSION': JSON.stringify(hash.digest('hex').slice(0, 16)),
        },
      };
    },
  };
}
