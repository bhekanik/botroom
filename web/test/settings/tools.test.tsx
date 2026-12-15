import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ComputersSection } from '@/settings/ComputersSection';
import { renderWorkspace, snapshot, stubFetch, v1, workspaceValue } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MAC = {
  id: 'w1',
  name: 'Studio Mac',
  online: true,
  revoked: false,
  capabilities: [],
  botIds: [],
  activeJobs: 0,
  seen: 0,
  inventory: { platform: 'darwin', capabilities: ['tool:gog', 'tool:gws'] },
  tools: { offered: ['gog', 'gws', 'mxr'], on: ['gog'], revision: 1 },
};

test('switching on a detected tool sends the new list with its revision, and Undo takes the change back', async () => {
  const { calls } = stubFetch(
    v1((path) =>
      path === '/api/v1/computers/w1/tools'
        ? { changed: true, id: 7, before: ['gog'], after: ['gog', 'gws'] }
        : path === '/api/v1/computers/w1/tools/undo'
          ? { changed: true, id: 8, before: ['gog', 'gws'], after: ['gog'] }
          : {},
    ),
  );
  renderWorkspace(<ComputersSection />, workspaceValue(snapshot({ workers: [MAC] })));
  const gws = screen.getByRole('switch', { name: 'Let bots use gws on Studio Mac' });
  expect(gws.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(gws);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() =>
    expect(calls.find((call) => call.path === '/api/v1/computers/w1/tools/undo')?.body).toEqual({
      id: 7,
    }),
  );
  expect(calls.find((call) => call.path === '/api/v1/computers/w1/tools')?.body).toEqual({
    tools: ['gog', 'gws'],
    expectedRevision: 1,
  });
});
