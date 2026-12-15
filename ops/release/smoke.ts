import { createHash } from 'node:crypto';
import { sleep } from './exec.ts';
import type { Manifest } from './manifest.ts';

export async function smokeOrigin(origin: string, manifest: Manifest): Promise<string[]> {
  const problems: string[] = [];
  const get = async (path: string, init: RequestInit = {}) =>
    fetch(new URL(path, origin), {
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      ...init,
    });
  try {
    const index = await get('/');
    const body = Buffer.from(await index.arrayBuffer());
    if (index.status !== 200) problems.push(`/ returned ${index.status}`);
    else if (
      createHash('sha256').update(body).digest('hex') !== manifest.files['web/dist/index.html']
    )
      problems.push('/ is not the released index.html');
    const asset = /\/assets\/index-[A-Za-z0-9_-]+\.js/.exec(body.toString())?.[0];
    if (!asset || !manifest.files[`web/dist${asset}`])
      problems.push('the index names no released script');
    else {
      const head = await get(asset, { method: 'HEAD' });
      if (head.status !== 200 || !/immutable/.test(head.headers.get('cache-control') ?? ''))
        problems.push(`${asset} is not served immutable`);
    }
    for (const [path, want] of [
      ['/sign-in', 200],
      ['/api/state', 401],
      ['/api/events', 401],
    ] as const) {
      const response = await get(path);
      if (response.status !== want)
        problems.push(`${path} returned ${response.status}, expected ${want}`);
      await response.body?.cancel();
    }
  } catch (error) {
    problems.push(`request failed: ${(error as Error).message}`);
  }
  return problems;
}

export async function retrying(check: () => Promise<string[]>, attempts = 4): Promise<string[]> {
  let problems: string[] = [];
  for (let i = 0; i < attempts; i++) {
    problems = await check();
    if (!problems.length) return [];
    await sleep(7_500);
  }
  return problems;
}
