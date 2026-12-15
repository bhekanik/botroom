import { z } from 'zod';
import { open, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { ReadableStream } from 'node:stream/web';
import { coordinator, session } from './session.ts';
import type { RequestOptions } from './input.ts';
import type { Command, schemaFor } from './catalog.ts';

export function print(value: ReturnType<typeof schemaFor> | z.JSONType) {
  console.log(JSON.stringify(value, null, process.stdout.isTTY ? 2 : 0));
}
export async function request(
  c: Command,
  r: Pick<RequestOptions, 'path' | 'headers' | 'body' | 'timeout'>,
  signal?: AbortSignal,
) {
  const origin = coordinator();
  const save =
    c.path.startsWith('/install/') || c.id === 'calls.ring-receipt'
      ? undefined
      : session(origin, r.headers, r.path);
  const response = await fetch(origin + r.path, {
    method: c.method,
    headers: r.headers,
    redirect: 'manual',
    body: r.body,
    signal: signal ?? (r.timeout ? AbortSignal.timeout(Math.ceil(r.timeout * 1000)) : undefined),
  });
  save?.(response, response.ok && c.id === 'logout');
  if (c.id === 'page.open' && [302, 303, 307].includes(response.status)) {
    const link = response.headers.get('location');
    if (!link || link.startsWith('/sign-in')) throw new Error('Sign in to open this page.');
    return Response.json({ url: new URL(link, origin).href });
  }
  if (!response.ok) {
    const message = await response.text();
    let detail: unknown;
    try {
      detail = JSON.parse(message);
    } catch {
      detail = message.slice(0, 4096);
    }
    throw new Error(
      JSON.stringify({
        status: response.status,
        detail,
        hint: response.status === 401 ? 'Run botroom login --email ADDRESS.' : undefined,
      }),
    );
  }
  if (save && !r.path.startsWith('/api/v1/')) {
    const data = z
      .union([z.array(z.json()), z.record(z.string(), z.json())])
      .parse(await response.json());
    if (!Array.isArray(data)) delete data.token;
    return Response.json(data);
  }
  return response;
}
export async function execute(c: Command, r: RequestOptions) {
  if (!r.output) return display(await request(c, r), r);
  const file = await open(r.output, 'wx', 0o600);
  try {
    const response = await request(c, r);
    if (response.body instanceof ReadableStream)
      await pipeline(response.body, file.createWriteStream());
  } catch (error) {
    await unlink(r.output);
    throw error;
  } finally {
    await file.close();
  }
}
async function display(response: Response, r: RequestOptions) {
  const type = response.headers.get('content-type') ?? '';
  if (!response.body) return;
  if (!r.raw && type.includes('application/json')) {
    const json = await response.json();
    const result = r.data ? z.object({ data: z.json() }).safeParse(json) : undefined;
    print(result?.success ? result.data.data : json);
    return;
  }
  if (r.data) throw new Error('--data needs a JSON response.');
  if (process.stdout.isTTY && !r.raw && !type.startsWith('text/'))
    throw new Error('Use --output FILE to save binary data.');
  if (!(response.body instanceof ReadableStream)) throw new Error('Expected a response stream.');
  await pipeline(response.body, process.stdout, { end: false });
}
