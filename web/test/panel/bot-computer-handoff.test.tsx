import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BotComputerBar } from '@/chat/BotComputerBar';
import { parseState } from '@/data/schema';
import { botActivity } from '@/live/bot-activity';
import { closeComputerStage } from '@/panel';
import { LiveScreen } from '@/panel/computer/LiveScreen';
import { BOT, renderWorkspace, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));

vi.mock('@/routes', () => ({
  usePanelRoute: () => ({
    tab: undefined,
    note: undefined,
    open: vi.fn(),
    openNote: vi.fn(),
    close: vi.fn(),
    toggle: vi.fn(),
  }),
  useSettingsNavigation: () => ({
    section: undefined,
    open: vi.fn(),
    close: vi.fn(),
  }),
}));

afterEach(() => {
  closeComputerStage();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;

function computerState(overrides: {
  controlledBy?: 'bot' | 'you' | null;
  needsYou?: boolean;
  needsReason?: string;
  needsHost?: string;
  heldByYou?: boolean;
  owner?: boolean;
  controlExpiresAt?: number;
  jobState?: string;
  view?: boolean;
  stillLine?: string;
}) {
  return snapshot({
    bots: [BOT],
    chats: [{ id: 'chat-1', botId: BOT.id, parentId: null }],
    botComputers: {
      [BOT.id]: {
        state: 'running',
        host: 'Descartes',
        passedOver: [],
        minutesThisMonth: 1.5,
        controlledBy: overrides.controlledBy ?? 'bot',
        ...(overrides.needsYou ? { needsYou: true } : {}),
        ...(overrides.needsReason ? { needsReason: overrides.needsReason } : {}),
        ...(overrides.needsHost ? { needsHost: overrides.needsHost } : {}),
        ...(overrides.controlExpiresAt ? { controlExpiresAt: overrides.controlExpiresAt } : {}),
      },
    },
    cloud: {
      enabled: true,
      budget: null,
      notice: '',
      computers: [
        {
          id: 'comp-1',
          role: 'primary',
          state: 'running',
          botId: BOT.id,
          lastActivity: Date.now(),
          lease: { jobId: 'job-1', deadline: Date.now() + 600_000, warning: false },
          still: overrides.stillLine
            ? { line: overrides.stillLine, version: 2, waiting: false }
            : null,
        },
      ],
      jobs: [
        {
          id: 'job-1',
          requestId: 'req-1',
          created: Date.now(),
          owner: overrides.owner ?? false,
          state: overrides.jobState ?? 'leased',
          computerId: 'comp-1',
          view: overrides.view ?? true,
          ...(overrides.heldByYou ? { heldByYou: true } : {}),
          ...(overrides.needsYou ? { needsYou: true } : {}),
          ...(overrides.needsReason ? { needsReason: overrides.needsReason } : {}),
          ...(overrides.needsHost ? { needsHost: overrides.needsHost } : {}),
          ...(overrides.controlExpiresAt ? { controlExpiresAt: overrides.controlExpiresAt } : {}),
        },
      ],
    },
  });
}

test('BotComputerBar opens ComputerStage, shows live narration, and hands back with an optional note', async () => {
  const { calls } = stubFetch((path) => {
    if (path.endsWith('/computer/actions')) return { actions: [] };
    if (path.endsWith('/bot-computer/handback')) return { controller: 'bot', revision: 3 };
    return { ok: true };
  });
  const state = computerState({
    controlledBy: 'you',
    heldByYou: true,
    jobState: 'waiting_controller',
    controlExpiresAt: Date.now() + 45_000,
  });
  renderWorkspace(
    <BotComputerBar bot={bot} chatId="chat-1" state={state} />,
    workspaceValue(state),
  );
  expect(screen.getByText(/You have control of/)).toBeTruthy();
  expect(screen.getByText(/Idle timeout in/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Open screen' }));
  const stage = await screen.findByRole('dialog', { name: 'You have control' });
  const noteInput = within(stage).getByLabelText(/Optional note for/);
  fireEvent.change(noteInput, { target: { value: 'Signed in and picked Tuesday slot' } });
  fireEvent.click(within(stage).getByRole('button', { name: 'Hand back' }));

  await waitFor(() =>
    expect(calls.some((call) => call.path.endsWith('/bot-computer/handback'))).toBe(true),
  );
  const handbackCall = calls.find((call) => call.path.endsWith('/bot-computer/handback'))!;
  expect(handbackCall.body).toEqual({
    jobId: 'job-1',
    note: 'Signed in and picked Tuesday slot',
  });
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'You have control' })).toBeNull(),
  );
});

test('BotComputerBar renders host badge, full reason, and keeps errors visible on takeover failure', async () => {
  stubFetch((path) => {
    if (path.endsWith('/bot-computer/takeover'))
      return new Response(
        JSON.stringify({
          error: { code: 'operation_denied', message: 'Host needs an update before takeover.' },
        }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    return { ok: true };
  });
  const state = computerState({
    controlledBy: 'bot',
    needsYou: true,
    needsHost: 'portal.example.com',
    needsReason: 'Complete the human verification check.',
  });
  renderWorkspace(
    <BotComputerBar bot={bot} chatId="chat-1" state={state} />,
    workspaceValue(state),
  );
  expect(screen.getByText('portal.example.com')).toBeTruthy();
  expect(screen.getByText('Complete the human verification check.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Take control' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Host needs an update before takeover.');
});

test('LiveScreen surfaces 4409 busy state with Show here takeover recovery', async () => {
  const urls: string[] = [];
  const sockets: {
    onopen: (() => void) | null;
    onclose: ((event: { code: number; reason: string }) => void) | null;
    close: () => void;
    readyState: number;
    binaryType: string;
  }[] = [];

  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    binaryType = 'arraybuffer';
    onopen: (() => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onclose: ((event: { code: number; reason: string }) => void) | null = null;
    constructor(url: string) {
      urls.push(url);
      sockets.push(this);
    }
    send() {}
    close() {}
  }

  const channels: MessageChannel[] = [];
  const OriginalMessageChannel = globalThis.MessageChannel;
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal(
    'MessageChannel',
    class extends OriginalMessageChannel {
      constructor() {
        super();
        channels.push(this);
      }
    },
  );

  render(
    <LiveScreen
      chatId="chat-1"
      jobId="job-1"
      mode="watch"
      botName="ButlerBot"
      label="ButlerBot is working · live"
      lead={null}
    />,
  );
  const frame = screen.getByTitle('ButlerBot’s cloud computer') as HTMLIFrameElement;
  const key = new URL(frame.src, 'http://localhost').hash.slice(1);
  vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {});

  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'null',
        source: frame.contentWindow,
        data: { key, job: 'job-1', mode: 'watch' },
      }),
    );
  });

  const conn = new OriginalMessageChannel();
  act(() => {
    channels[0]!.port2.postMessage('connect', [conn.port1]);
  });
  await waitFor(() => expect(sockets).toHaveLength(1));
  expect(urls[0]).not.toContain('take=1');

  act(() => {
    sockets[0]!.onclose?.({ code: 4409, reason: 'Another viewer has this computer open.' });
  });

  expect(await screen.findByText('Open in another tab or device')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show here' }));

  const nextFrame = screen.getByTitle('ButlerBot’s cloud computer') as HTMLIFrameElement;
  const nextKey = new URL(nextFrame.src, 'http://localhost').hash.slice(1);
  vi.spyOn(nextFrame.contentWindow!, 'postMessage').mockImplementation(() => {});
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'null',
        source: nextFrame.contentWindow,
        data: { key: nextKey, job: 'job-1', mode: 'watch' },
      }),
    );
  });
  const conn2 = new OriginalMessageChannel();
  act(() => {
    channels[1]!.port2.postMessage('connect', [conn2.port1]);
  });
  await waitFor(() => expect(sockets).toHaveLength(2));
  expect(urls[1]).toContain('take=1');
});

test('botActivity surfaces computer needsYou and active control in the sidebar', () => {
  const needs = computerState({ controlledBy: 'bot', needsYou: true, needsReason: 'Sign in' });
  const needsActivity = botActivity(needs, BOT.id, 'chat-1');
  expect(needsActivity.state).toBe('needs-you');
  expect(needsActivity.label).toBe('Needs you in its browser');
  expect(needsActivity.needsYou).toBe(1);

  const held = computerState({ controlledBy: 'you', heldByYou: true });
  const heldActivity = botActivity(held, BOT.id, 'chat-1');
  expect(heldActivity.state).toBe('working');
  expect(heldActivity.label).toBe('You have control of its browser');
});

test('BotComputerBar distinguishes own computer sessions from bot takeover', () => {
  const state = computerState({
    controlledBy: 'you',
    heldByYou: false,
    owner: true,
    jobState: 'leased',
  });
  renderWorkspace(
    <BotComputerBar bot={bot} chatId="chat-1" state={state} />,
    workspaceValue(state),
  );
  expect(screen.getByText(/Your session on/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open screen' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Hand back' })).toBeNull();
  expect(screen.queryByText(/paused until you hand control back/)).toBeNull();
});
