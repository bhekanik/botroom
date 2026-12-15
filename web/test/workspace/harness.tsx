import { useSyncExternalStore, type ReactNode } from 'react';
import { vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseState, type WorkspaceState } from '@/data/schema';
import { seededFaces } from '@/faces/face-spec';
import { botActivity } from '@/live/bot-activity';
import { WorkspaceContext, type WorkspaceValue } from '@/workspace-context';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';

export type Call = { path: string; body: unknown; headers: Record<string, string> };

export const isSend = (path: string) =>
  path.startsWith('/api/v1/chats/') && path.endsWith('/messages');

export function acceptedSend(path: string, input: unknown) {
  if (!isSend(path) || !input || typeof input !== 'object' || !('operationId' in input))
    throw new Error('Expected a chat submit.');
  return {
    operationId: input.operationId,
    operation: 'chat.submit',
    chatId: decodeURIComponent(path.slice('/api/v1/chats/'.length, -'/messages'.length)),
    admission: 'accepted',
    execution: 'running',
    native: { kind: 'run', runId: 'fixture-run' },
  };
}

const inEnvelope = (path: string, result: unknown): unknown => {
  if (!path.startsWith('/api/v1/')) return result;
  const wrapped =
    typeof result === 'object' &&
    result !== null &&
    'data' in result &&
    Object.keys(result).every((key) => key === 'data' || key === 'meta');
  return wrapped ? result : { data: result };
};
export function stubFetch(respond: (path: string, body: unknown) => unknown = () => ({})) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ path, body, headers: (init?.headers ?? {}) as Record<string, string> });
    const result = await respond(path, body);
    if (result instanceof Response) return result;
    return new Response(JSON.stringify(inEnvelope(path, result ?? {})), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  return {
    calls,
    fetch,
    posts: () =>
      calls.filter(
        (c) => c.path !== '/api/v1/workspace' && !c.path.startsWith('/api/v1/workspace?'),
      ),
  };
}

export const v1 =
  (respond: (path: string, body: unknown) => unknown) =>
  (path: string, body: unknown): unknown => {
    const wrap = (value: unknown) => (value instanceof Response ? value : { data: value });
    const out = respond(path, body);
    return out instanceof Promise ? out.then(wrap) : wrap(out);
  };
export const v1Only =
  (respond: (path: string, body: unknown) => unknown) =>
  (path: string, body: unknown): unknown =>
    path.startsWith('/api/v1/') ? v1(respond)(path, body) : respond(path, body);
export const v1Error = (message: string, status = 400, code = 'invalid_input') =>
  new Response(JSON.stringify({ error: { code, message, outcome: 'not_accepted' } }), { status });

export const BOT = {
  id: 'bot',
  name: 'Researcher',
  provider: 'openai',
  model: 'gpt-5.5',
  created: '2026-11-01T00:00:00Z',
};
export const CHAT = {
  id: 'here',
  botId: 'bot',
  title: 'Garden',
  parentId: null,
  created: '2026-11-01T00:00:00Z',
  busy: false,
  lastRunId: 'run-1',
  conversationModel: {
    override: null,
    effective: { provider: 'openai', model: 'gpt-5.5' },
    revision: 2,
  },
  lifecycle: { revision: 1, resolved: false, pinned: false, excluded: false },
};

export function snapshot(raw: Record<string, unknown> = {}): WorkspaceState {
  return parseState({
    bots: [BOT],
    chats: [CHAT],
    models: [{ provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5' }],
    settings: { timezone: 'Europe/London' },
    attention: { context: 'session-a', chats: [], received: [], unread: [], items: [] },
    view: { entries: [], docs: {} },
    ...raw,
  });
}

export function workspaceValue(
  state: WorkspaceState,
  overrides: Partial<WorkspaceValue> = {},
): WorkspaceValue {
  const botId = overrides.botId ?? state.bots[0]?.id ?? null;
  const chatId =
    overrides.chatId !== undefined
      ? overrides.chatId
      : (state.chats.find((c) => c.botId === botId)?.id ?? null);
  return {
    state,
    loadingChat: false,
    settled: true,
    error: null,
    bot: state.bots.find((b) => b.id === botId) ?? null,
    chat: state.chats.find((c) => c.id === chatId) ?? null,
    botId,
    chatId,
    faces: seededFaces(state.bots.map((b) => b.id)),
    activity: (id) => botActivity(state, id, chatId),
    groupId: null,
    openGroup: vi.fn(),
    openNewGroup: vi.fn(),
    refresh: vi.fn(async () => {}),
    openBot: vi.fn(),
    openDesk: vi.fn(async () => 'desk'),
    openChat: vi.fn(),
    sending: null,
    setSending: vi.fn(),
    card: undefined,
    narrow: false,
    openNewBot: vi.fn(),
    home: false,
    openHome: vi.fn(),
    ...overrides,
  };
}

export function renderWorkspace(ui: ReactNode, value: WorkspaceValue) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ToastProvider>
          <WorkspaceContext.Provider value={value}>{node}</WorkspaceContext.Provider>
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
  const result = render(wrap(ui));
  return {
    ...result,
    client,
    rerenderWith: (next: WorkspaceValue, node: ReactNode = ui) =>
      result.rerender(
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <ToastProvider>
              <WorkspaceContext.Provider value={next}>{node}</WorkspaceContext.Provider>
            </ToastProvider>
          </TooltipProvider>
        </QueryClientProvider>,
      ),
  };
}

export async function renderInRouter(
  ui: ReactNode,
  value: WorkspaceValue,
  path = '/b/bot/c/here',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
    await import('@tanstack/react-router');
  const holder: { value: WorkspaceValue; ui: ReactNode; version: number } = {
    value,
    ui,
    version: 0,
  };
  const listeners = new Set<() => void>();
  const Shell = () => {
    useSyncExternalStore(
      (l) => {
        listeners.add(l);
        return () => {
          listeners.delete(l);
        };
      },
      () => holder.version,
    );
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ToastProvider>
            <WorkspaceContext.Provider value={holder.value}>{holder.ui}</WorkspaceContext.Provider>
          </ToastProvider>
        </TooltipProvider>
      </QueryClientProvider>
    );
  };
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: '/b/$botId/c/$chatId',
    component: Shell,
  });
  const desk = createRoute({ getParentRoute: () => root, path: '/b/$botId', component: Shell });
  const home = createRoute({ getParentRoute: () => root, path: '/', component: Shell });
  const group = createRoute({ getParentRoute: () => root, path: '/g/$groupId', component: Shell });
  const search = createRoute({ getParentRoute: () => root, path: '/search', component: Shell });
  const logs = createRoute({ getParentRoute: () => root, path: '/logs', component: Shell });
  const router = createRouter({
    routeTree: root.addChildren([page, desk, home, group, search, logs]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const result = render(<RouterProvider router={router} />);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return {
    ...result,
    router,
    client,
    update: (next: WorkspaceValue) => {
      act(() => {
        holder.value = next;
        holder.version++;
        for (const l of listeners) l();
      });
    },
  };
}
