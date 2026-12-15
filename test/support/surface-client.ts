import { createHash, randomUUID } from 'node:crypto';
import type { ReaderRuntime } from '../../server/application/workspace-state.ts';
import type { Privacy } from '../../server/access/index.ts';

export function uuidOf(text: unknown) {
  if (text === undefined || text === null) return randomUUID();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(text)))
    return String(text).toLowerCase();
  const h = createHash('sha1').update(`surface-client:${text}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const enc = encodeURIComponent as (value: unknown) => string;
const pick = (object: Legacy, keys: readonly string[]) =>
  Object.fromEntries(
    keys.filter((key) => object[key] !== undefined).map((key) => [key, object[key]]),
  );
const op = (id: unknown) => ({ operationId: uuidOf(id) });

type Legacy = Record<string, unknown>;
type Receipt = {
  operationId: string;
  native: { submissionId?: string; jobId?: string; kind?: string };
};
type Mapped = {
  path: string;
  method: 'GET' | 'POST';
  body?: Legacy;
  result?: ((receipt: Receipt) => unknown) | undefined;
};

export function toV1(method: string, pathname: string, input?: Legacy | null): Mapped | null {
  const [path, query = ''] = pathname.split('?') as [string, string?];
  const params = new URLSearchParams(query);
  const post = (to: string, body: Legacy, result?: Mapped['result']): Mapped => ({
    path: to,
    method: 'POST',
    body,
    result,
  });
  const get = (to: string, result?: Mapped['result']): Mapped => ({
    path: to,
    method: 'GET',
    result,
  });
  if (method === 'GET') {
    if (path === '/api/state') return get(`/api/v1/workspace${query ? `?${query}` : ''}`);
    if (path === '/api/groups/transcript')
      return get(`/api/v1/groups/${enc(params.get('group'))}/transcript`);
    if (path === '/api/artifacts') return get(`/api/v1/bots/${enc(params.get('bot'))}/library`);
    if (path === '/api/pages') return get(`/api/v1/pages${query ? `?${query}` : ''}`);
    if (path === '/api/pages/settings') return get('/api/v1/page-settings');
    return null;
  }
  const body = input ?? {};
  switch (path) {
    case '/api/messages':
      return post(
        `/api/v1/chats/${enc(body.chatId)}/messages`,
        { ...op(body.requestId), text: body.content, attachmentIds: body.attachmentIds ?? [] },
        (receipt) => ({
          id: receipt.native.submissionId ?? receipt.native.jobId ?? receipt.operationId,
          ...(receipt.native.kind === 'dream' ? { dream: true } : {}),
          receipt,
        }),
      );
    case '/api/messages/retry':
      return post(`/api/v1/chats/${enc(body.chatId)}/retry`, {
        ...op(body.actionId),
        ...pick(body, ['model', 'scope', 'regenerate', 'content']),
      });
    case '/api/groups':
      return post('/api/v1/groups', {
        ...op(body.actionId),
        ...pick(body, ['name', 'people', 'botIds', 'persistent', 'message']),
      });
    case '/api/groups/message':
      return post(`/api/v1/groups/${enc(body.groupId)}/messages`, {
        ...op(body.requestId),
        ...pick(body, ['content', 'addressed']),
      });
    case '/api/groups/retry':
      return post(`/api/v1/groups/${enc(body.groupId)}/retry`, {
        ...op(body.actionId),
        botId: body.bot,
        ...pick(body, ['model']),
      });
    case '/api/groups/read':
      return post(`/api/v1/groups/${enc(body.groupId)}/read`, pick(body, ['through']));
    case '/api/groups/members':
      return post(`/api/v1/groups/${enc(body.groupId)}/members`, {
        ...op(body.actionId),
        ...pick(body, ['person', 'botId', 'add']),
      });
    case '/api/groups/settings':
      return post(`/api/v1/groups/${enc(body.groupId)}/settings`, {
        ...op(body.actionId),
        ...pick(body, ['name', 'persistent']),
      });
    case '/api/groups/leave':
      return post(`/api/v1/groups/${enc(body.groupId)}/leave`, op(body.actionId));
    case '/api/groups/restore':
      return post(`/api/v1/groups/${enc(body.groupId)}/restore`, op(body.actionId));
    case '/api/artifacts/save':
      return post(`/api/v1/chats/${enc(body.chatId)}/library`, {
        ...op(body.actionId),
        ...pick(body, ['entryId', 'text', 'name', 'image']),
      });
    case '/api/artifacts/remove':
      return post(`/api/v1/library/${enc(body.id)}/remove`, pick(body, ['context']));
    case '/api/artifacts/delete-request':
      return post(`/api/v1/library/${enc(body.id)}/delete-request`, pick(body, ['context']));
    case '/api/pages/visibility':
      return post(
        `/api/v1/pages/${enc(body.id)}/visibility`,
        pick(body, ['context', 'visibility']),
      );
    case '/api/pages/keep':
      return post(`/api/v1/pages/${enc(body.id)}/keep`, pick(body, ['context', 'keep']));
    case '/api/pages/delete':
      return post(`/api/v1/pages/${enc(body.id)}/delete`, pick(body, ['context']));
    case '/api/pages/from-card':
      return post(`/api/v1/chats/${enc(body.chatId)}/pages`, pick(body, ['context', 'callId']));
    case '/api/pages/settings':
      return post('/api/v1/page-settings', pick(body, ['context', 'expiryDays']));
    default:
      return null;
  }
}

type LegacyInit = Omit<RequestInit, 'body' | 'headers'> & {
  body?: unknown;
  headers?: Record<string, string>;
};

export async function viaV1(base: string, pathname: string, init: LegacyInit = {}) {
  const method = (init.method ?? 'GET').toUpperCase();
  const given = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
  const mapped = toV1(method, pathname, given);
  if (!mapped) return fetch(base + pathname, init as RequestInit);
  const body =
    mapped.body &&
    pathname.startsWith('/api/pages') &&
    init.headers?.['x-botroom-context'] &&
    mapped.body.context === undefined
      ? { ...mapped.body, context: init.headers['x-botroom-context'] }
      : mapped.body;
  const response = await fetch(base + mapped.path, {
    ...(init as RequestInit),
    method: mapped.method,
    ...(body === undefined ? { body: undefined } : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json: { data?: unknown; error?: { message?: unknown; reason?: unknown } } | null;
  try {
    json = JSON.parse(text);
  } catch {
    return new Response(text, {
      status: response.status,
      headers: { 'content-type': response.headers.get('content-type') ?? 'text/plain' },
    });
  }
  const flat =
    response.ok && json?.data !== undefined
      ? mapped.result
        ? mapped.result(json.data as Receipt)
        : json.data
      : typeof json?.error?.message === 'string'
        ? { error: json.error.message, ...(json.error.reason ? { code: json.error.reason } : {}) }
        : json;
  return new Response(JSON.stringify(flat), {
    status: response.status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function workspaceFor(
  runtime: ReaderRuntime & { privacy?: Privacy; store: Privacy['store'] },
  { accountId = 'owner', owner = true } = {},
) {
  const [{ createWorkspaceReader }, { Privacy }, { accountKey }] = await Promise.all([
    import('../../server/application/workspace-state.ts'),
    import('../../server/access/privacy.ts'),
    import('../../server/access/index.ts'),
  ]);
  const privacy = runtime.privacy ?? new Privacy(runtime.store);
  const read = createWorkspaceReader({
    runtime,
    privacy,
    access: { people: () => [] },
    accountAttention: async () => ({ items: [], chats: [], received: [], unread: [] }),
    withMedia: (entries) => entries,
  });
  return read({ account: accountKey({ accountId, owner }), accountId, context: 'ctx' }, {});
}
