import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderInRouter, stubFetch, v1Error, workspaceValue, BOT } from '../workspace/harness';
import { NewGroup } from '@/groups/NewGroup';
import { parseState } from '@/data/schema';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

test('the first message creates the group once; a failed try can be sent again', async () => {
  let fail = true;
  const { posts } = stubFetch((path) =>
    path === '/api/v1/groups'
      ? fail
        ? v1Error('Cannot connect', 500, 'internal')
        : { id: 'made' }
      : {},
  );
  const state = parseState({
    bots: [{ ...BOT, id: 'chef', name: 'Chef' }],
    people: [{ key: 'account:n', name: 'Naledi', email: 'naledi@example.com' }],
  });
  const openGroup = vi.fn();
  await renderInRouter(<NewGroup />, workspaceValue(state, { openGroup }), '/');
  fireEvent.click(screen.getByRole('button', { name: /Naledi/ }));
  fireEvent.click(screen.getByRole('button', { name: /Chef/ }));
  fireEvent.change(screen.getByLabelText('Group name'), { target: { value: ' Weekend ' } });
  fireEvent.click(screen.getByRole('switch', { name: 'Keep this group' }));
  const message = screen.getByLabelText('First message') as HTMLTextAreaElement;
  fireEvent.change(message, { target: { value: 'plan dinners' } });
  const start = screen.getByRole('button', { name: 'Start the group' }) as HTMLButtonElement;
  fireEvent.click(start);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Something went wrong on the Botroom server',
  );
  expect(start.disabled).toBe(false);
  fail = false;
  fireEvent.keyDown(message, { key: 'Enter' });
  await waitFor(() => expect(openGroup).toHaveBeenCalledWith('made'));
  fireEvent.keyDown(message, { key: 'Enter' });
  expect(start.disabled).toBe(true);
  expect(message.disabled).toBe(true);
  const created = posts().filter((call) => call.path === '/api/v1/groups');
  expect(created).toHaveLength(2);
  expect(created[1]!.body).toMatchObject({
    name: 'Weekend',
    people: ['account:n'],
    botIds: ['chef'],
    persistent: true,
    message: { content: 'plan dinners', addressed: ['chef'] },
  });
});
