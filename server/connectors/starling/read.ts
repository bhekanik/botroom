import { redactionVariants } from '../../trust/index.ts';
import { STARLING_HOST, type BotUse, type Vault } from '../../vault/index.ts';
import { object, project, timestamp, uuid, type Action } from './projection.ts';

const ORIGIN = `https://${STARLING_HOST}`;
const MAX_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 8000;

function route(input: unknown): { action: Action; url: URL } {
  const args = object(input);
  const { action, accountUid, from, to } = args;
  const fields = Reflect.ownKeys(args).length;
  if (!Object.hasOwn(args, 'action')) throw new Error();
  if (action === 'accounts' && fields === 1)
    return { action, url: new URL('/api/v2/accounts', ORIGIN) };
  if (!Object.hasOwn(args, 'accountUid') || !uuid(accountUid)) throw new Error();
  if (action === 'balance' && fields === 2)
    return { action, url: new URL(`/api/v2/accounts/${accountUid}/balance`, ORIGIN) };
  if (
    action !== 'settled_transactions' ||
    fields !== 4 ||
    !Object.hasOwn(args, 'from') ||
    !Object.hasOwn(args, 'to') ||
    !timestamp(from) ||
    !timestamp(to)
  )
    throw new Error();
  const window = Date.parse(to) - Date.parse(from);
  if (window <= 0 || window > MAX_WINDOW_MS) throw new Error();
  const url = new URL(`/api/v2/feed/account/${accountUid}/settled-transactions-between`, ORIGIN);
  url.searchParams.set('minTransactionTimestamp', from);
  url.searchParams.set('maxTransactionTimestamp', to);
  return { action, url };
}

async function json(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error();
  try {
    if (
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length')) > MAX_BYTES
    )
      throw new Error();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BYTES) throw new Error();
      chunks.push(chunk.value);
    }
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)),
    ) as unknown;
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function readStarling(
  vault: Vault,
  principal: BotUse,
  input: unknown,
  { signal, fetcher = fetch }: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
) {
  let request: ReturnType<typeof route>;
  try {
    request = route(input);
  } catch {
    return { ok: false, error: 'invalid_arguments' } as const;
  }
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
  if (abort.aborted) return { ok: false, error: 'cancelled' } as const;
  const result = vault.withStarlingCredential(principal, async (token, current) => {
    try {
      abort.throwIfAborted();
      const response = await fetcher(request.url, {
        method: 'GET',
        redirect: 'error',
        signal: abort,
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      abort.throwIfAborted();
      if (!response.ok || response.redirected) {
        void response.body?.cancel().catch(() => {});
        return {
          ok: false,
          error: response.status === 429 ? 'rate_limited' : 'upstream_error',
        } as const;
      }
      const data = project(request.action, await json(response, abort));
      abort.throwIfAborted();
      if (!current()) return { ok: false, error: 'not_authorized' } as const;
      const serialized = JSON.stringify(data);
      if (redactionVariants(token).some((variant) => serialized.includes(variant)))
        throw new Error();
      return { ok: true, data } as const;
    } catch {
      return {
        ok: false,
        error: signal?.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'upstream_error',
      } as const;
    }
  });
  return result ?? ({ ok: false, error: 'not_authorized' } as const);
}
