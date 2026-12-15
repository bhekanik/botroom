import { createHttpServer } from '../../server/entry/http-server.ts';
import type { HttpRuntime } from '../../server/entry/index.ts';
import { fake } from '../support/fake.ts';

export async function warmHttpAssets() {
  const server = createHttpServer(fake<HttpRuntime>({}));
  await new Promise<void>((resolve, reject) =>
    server.close((error?: NodeJS.ErrnoException) => {
      if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
      else resolve();
    }),
  );
}
