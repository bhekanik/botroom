import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { LibraryTab } from '@/panel/library/LibraryTab';
import {
  BOT,
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

const EMPTY = 'Files Researcher finds or makes appear here.';
const noPages = { pages: [], networkAllowed: true, expiryDays: 30, pagesHost: null };
const isPages = (path: string) => path.startsWith('/api/v1/pages?');
const render = () => {
  const state = snapshot({ bots: [BOT] });
  renderWorkspace(<LibraryTab bot={state.bots[0]!} />, workspaceValue(state));
};

test('a failed Pages read says so and retries, and the tab claims empty only once both reads answer', async () => {
  let attempts = 0;
  stubFetch((path) => {
    if (!isPages(path)) return { data: { artifacts: [] } };
    attempts += 1;
    return attempts === 1 ? v1Error('Pages down', 500, 'internal') : { data: noPages };
  });
  render();
  expect(await screen.findByText('Couldn’t load Researcher’s pages.')).toBeTruthy();
  expect(screen.queryByText(EMPTY)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(EMPTY)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(attempts).toBe(2);
});

test('files stay usable when Pages fails', async () => {
  stubFetch((path) =>
    isPages(path)
      ? v1Error('Pages down', 500, 'internal')
      : {
          data: {
            artifacts: [
              {
                id: 'a',
                jobId: 'j',
                chatId: 'here',
                name: 'notes.md',
                kind: 'job',
                hash: 'h',
                bytes: 4,
                created: 1,
              },
            ],
          },
        },
  );
  render();
  expect(await screen.findByText('Couldn’t load Researcher’s pages.')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'More for notes.md' })).toBeTruthy();
});

test('an empty Library is unknown while Pages is still loading', async () => {
  const { calls } = stubFetch((path) =>
    isPages(path) ? new Promise(() => {}) : { data: { artifacts: [] } },
  );
  render();
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByText('Looking through Researcher’s chats…')).toBeTruthy();
  expect(screen.queryByText(EMPTY)).toBeNull();
});
