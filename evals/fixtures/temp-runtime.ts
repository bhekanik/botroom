import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../server/runtime/index.ts';

type RuntimeOptions = Parameters<typeof createRuntime>[1];

export async function createTempRuntime(options: RuntimeOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-eval-'));
  let runtime: Awaited<ReturnType<typeof createRuntime>>;
  try {
    runtime = await createRuntime(directory, options);
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  let closed = false;
  return {
    runtime,
    directory,
    async close() {
      if (closed) return;
      closed = true;
      try {
        await runtime.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}
