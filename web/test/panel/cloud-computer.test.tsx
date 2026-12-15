import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { parseState } from '@/data/schema';
import type { Cloud } from '@/data';
import { CloudComputer } from '@/panel/computer/CloudComputer';
import { ComputerStill } from '@/panel/computer/ComputerStill';
import { LiveScreen } from '@/panel/computer/LiveScreen';
import { BOT, renderWorkspace, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const leased: Cloud = {
  enabled: true,
  budget: null,
  computers: [],
  notice: '',
  jobs: [
    {
      id: 'job',
      requestId: 'request',
      created: null,
      owner: true,
      state: 'leased',
      computerId: 'computer',
    },
  ],
};

function stubActions() {
  return stubFetch((_path, body) =>
    (body as { action?: { type: string } } | undefined)?.action?.type === 'screenshot'
      ? { mimeType: 'image/png', data: 'AAAA' }
      : { ok: true },
  );
}
const actions = (calls: { path: string; body: unknown }[]) =>
  calls
    .filter((call) => call.path.endsWith('/bot-computer/actions'))
    .map((call) => (call.body as { action: unknown }).action);

test('a leased computer takes one screenshot and sends only clicks that have a pointer position', async () => {
  const { calls } = stubActions();
  renderWorkspace(
    <CloudComputer bot={bot} chatId="here" cloud={leased} />,
    workspaceValue(snapshot()),
  );
  const image = await screen.findByRole('img', { name: /cloud computer\. Click to click there/ });
  expect(actions(calls)).toEqual([{ type: 'screenshot' }]);
  const target = image.closest('button')!;
  expect(target.tabIndex).toBe(-1);
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
    left: 10,
    top: 20,
    width: 512,
    height: 384,
  } as DOMRect);
  fireEvent.click(target);
  fireEvent.click(image, { clientX: 266, clientY: 212 });
  await waitFor(() => expect(actions(calls)).toHaveLength(3));
  expect(actions(calls).slice(1)).toEqual([
    { type: 'click', x: 512, y: 384 },
    { type: 'screenshot' },
  ]);
});

test('the release choice and a control sheet start empty each time they open', async () => {
  stubActions();
  renderWorkspace(
    <CloudComputer bot={bot} chatId="here" cloud={leased} />,
    workspaceValue(snapshot()),
  );
  await screen.findByRole('img', { name: /cloud computer/ });
  const release = () => fireEvent.click(screen.getByRole('button', { name: 'Release & pause' }));
  release();
  let dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('checkbox'));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  release();
  dialog = await screen.findByRole('alertdialog');
  expect((within(dialog).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

  const type = () => fireEvent.click(screen.getByRole('button', { name: 'Type' }));
  type();
  let sheet = await screen.findByRole('dialog', { name: 'Type text' });
  fireEvent.change(within(sheet).getByLabelText('Text'), { target: { value: 'draft' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  type();
  sheet = await screen.findByRole('dialog', { name: 'Type text' });
  expect((within(sheet).getByLabelText('Text') as HTMLInputElement).value).toBe('');
});

test('a newer still replaces the old picture and releases its object URL', async () => {
  let made = 0;
  const revoked: string[] = [];
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: () => `blob:still-${++made}`,
      revokeObjectURL: (url: string) => revoked.push(url),
    }),
  );
  stubFetch(() => new Response(new Blob(['png']), { status: 200 }));
  const still = (version: number) => (
    <ComputerStill
      botId="bot"
      botName="Researcher"
      version={version}
      line={null}
      waiting={false}
      working={false}
    />
  );
  const value = workspaceValue(snapshot());
  const view = renderWorkspace(still(1), value);
  const picture = () => screen.getByRole('img', { name: /last showed/ }).getAttribute('src');
  await waitFor(() => expect(picture()).toBe('blob:still-1'));
  await act(async () => view.rerenderWith(value, still(2)));
  expect(picture()).toBe('blob:still-1');
  await waitFor(() => expect(picture()).toBe('blob:still-2'), { timeout: 3000 });
  expect(revoked).toEqual(['blob:still-1']);
  view.unmount();
  expect(revoked).toEqual(['blob:still-1', 'blob:still-2']);
});

test('the mounted viewer gives a reloaded document a new connection', () => {
  const opened: MessageChannel[] = [];
  vi.stubGlobal(
    'MessageChannel',
    class extends MessageChannel {
      constructor() {
        super();
        opened.push(this);
      }
    },
  );
  render(
    <LiveScreen
      chatId="here"
      jobId="job"
      mode="watch"
      botName="Bot"
      label="Watching"
      lead={null}
    />,
  );
  const frame = screen.getByTitle('Bot’s cloud computer');
  if (!(frame instanceof HTMLIFrameElement) || !frame.contentWindow)
    throw new Error('The viewer frame is missing.');
  const source = frame.contentWindow;
  const offer = vi.spyOn(source, 'postMessage').mockImplementation(() => {});
  const key = new URL(frame.src).hash.slice(1);
  const ready = () =>
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'null',
        source,
        data: { key, job: 'job', mode: 'watch' },
      }),
    );
  ready();
  const close = vi.spyOn(opened[0]!.port1, 'close');
  ready();
  for (const channel of opened) channel.port2.close();
  expect(offer).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledOnce();
});
