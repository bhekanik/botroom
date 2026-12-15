import { act, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { Composer } from '@/chat/Composer';
import { CHAT, renderInRouter, snapshot, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));

test('a loaded composer leaves focus in the open menu', async () => {
  const state = snapshot({ chats: [CHAT] });
  const view = await renderInRouter(
    <>
      <div role="menu" aria-label="Account">
        <button role="menuitem">Settings</button>
      </div>
      <Composer />
    </>,
    workspaceValue(state, { loadingChat: true }),
  );
  const settings = screen.getByRole('menuitem', { name: 'Settings' });
  act(() => settings.focus());
  expect(document.activeElement).toBe(settings);
  expect(screen.queryByRole('textbox', { name: 'Message Researcher' })).toBeNull();

  view.update(workspaceValue(state));

  expect(screen.getByRole('textbox', { name: 'Message Researcher' })).toBeTruthy();
  expect(document.activeElement).toBe(settings);
});
