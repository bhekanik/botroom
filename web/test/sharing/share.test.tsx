import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { snapshot, renderWorkspace, stubFetch, workspaceValue, BOT } from '../workspace/harness';
import { ShareBotDialog } from '@/sharing/ShareBot';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const people = [
  { key: 'owner', name: 'Bhekani', email: 'b@example.test', you: true },
  { key: 'account:s', name: 'Sam', email: 's@example.test', you: false },
  { key: 'account:n', name: 'Naledi', email: 'n@example.test', you: false },
  { key: 'account:t', name: 'Thandi', email: 't@example.test', you: false },
];
const mine = {
  ...BOT,
  access: { mine: true, owner: 'Bhekani', sharedWith: [{ key: 'account:t', name: 'Thandi' }] },
};

describe('the share sheet', () => {
  test('Share sends one request for the person whose switch moved, once, even on a double click', async () => {
    let release: () => void = () => {};
    const { posts } = stubFetch((path) =>
      path === '/api/v1/bots/bot/share'
        ? new Promise((resolve) => {
            release = () =>
              resolve({
                data: {
                  subject: 'bot',
                  id: 'bot',
                  person: 'account:n',
                  shared: true,
                  changed: true,
                },
              });
          })
        : {},
    );
    const state = snapshot({ bots: [mine], people });
    const onOpenChange = vi.fn();
    renderWorkspace(
      <ShareBotDialog bot={state.bots[0]!} open onOpenChange={onOpenChange} />,
      workspaceValue(state),
    );
    const share = screen.getByRole('button', { name: 'Share' });
    fireEvent.click(screen.getByRole('switch', { name: 'Share with Naledi' }));
    fireEvent.click(share);
    fireEvent.click(share);
    await act(async () => {
      release();
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(posts().filter((c) => c.path === '/api/v1/bots/bot/share')).toHaveLength(1);
    expect(posts()[0]).toMatchObject({
      body: { person: 'account:n', shared: true, operationId: expect.any(String) },
    });
  });
});
