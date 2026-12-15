import { readFileSync } from 'node:fs';
import { PersonalSpendHolds } from '../../server/spend/personal-spend-holds.ts';
import type { PiModel } from '../../server/models/index.ts';
import type { OpenRouterEntry } from '../../server/models/openrouter-catalog.ts';

export const LIVE = JSON.parse(
  readFileSync(new URL('../fixtures/openrouter-models.json', import.meta.url), 'utf8'),
).data as OpenRouterEntry[];
export const KEY_A = ['sk', 'or', 'v1', 'a'.repeat(64)].join('-');
export const KEY_B = ['sk', 'or', 'v1', 'b'.repeat(64)].join('-');

export function scriptedOpenRouter(keyOf = (account: string) => `key-of-${account}`) {
  const holds = new PersonalSpendHolds();
  return {
    begin: ({ account, model }: { account: string; model: PiModel }) => {
      const hold = holds.reserve({ account, amountMicros: 0, resource: model.id });
      return { apiKey: keyOf(account), model, reservation: hold.id, hold };
    },
    release: (id: string) => holds.release(id),
  };
}

export function fakeOpenRouter({
  keys = [KEY_A, KEY_B],
  data = LIVE as OpenRouterEntry[] | ((auth: string | undefined) => unknown),
} = {}) {
  const calls: { path: string; auth: string | undefined }[] = [];
  const fetch = async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const auth = (init.headers as Record<string, string> | undefined)?.authorization?.replace(
      /^Bearer /,
      '',
    );
    const path = new URL(url as string | URL).pathname.replace('/api/v1', '');
    calls.push({ path, auth });
    if (!(keys as readonly (string | undefined)[]).includes(auth))
      return new Response(JSON.stringify({ error: { message: `bad key ${auth}` } }), {
        status: 401,
      });
    if (path === '/key') return Response.json({ data: { label: 'test' } });
    if (path === '/models/user')
      return Response.json({ data: typeof data === 'function' ? data(auth) : data });
    return new Response('{}', { status: 404 });
  };
  return { fetch, calls, keys };
}
