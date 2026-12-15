import { afterEach, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { useDeviceTimezone } from '@/app/use-device-timezone';
import { WorkspaceContext } from '@/workspace-context';
import { snapshot, stubFetch, workspaceValue } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

function Probe() {
  useDeviceTimezone();
  return null;
}

it('sends the device’s timezone once, again when the device moves, and never over a choice made by hand', async () => {
  const read = Intl.DateTimeFormat.prototype.resolvedOptions;
  let device = 'Europe/London';
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
    this: Intl.DateTimeFormat,
  ) {
    return { ...read.call(this), timeZone: device };
  });
  const { posts } = stubFetch((_path, body) => {
    const { timezone } = body as { timezone: string };
    return {
      timezone,
      setting: 'timezone',
      before: null,
      after: timezone,
      revision: 1,
      auditId: 1,
    };
  });
  const sent = () => posts().map((call) => (call.body as { timezone: string }).timezone);
  const refresh = vi.fn(async () => {});
  const at = (timezone: string | null, owner = true) => (
    <WorkspaceContext.Provider
      value={workspaceValue(snapshot({ settings: { timezone }, viewer: { owner } }), { refresh })}
    >
      <Probe />
    </WorkspaceContext.Provider>
  );
  const returnToApp = () => document.dispatchEvent(new Event('visibilitychange'));

  render(at('Africa/Johannesburg', false)).unmount();
  expect(sent()).toEqual([]);

  const view = render(at('Africa/Johannesburg'));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(sent()).toEqual(['Europe/London']);

  view.rerender(at('Asia/Tokyo'));
  returnToApp();
  expect(sent()).toEqual(['Europe/London']);

  view.rerender(at(null));
  returnToApp();
  expect(sent()).toEqual(['Europe/London']);

  device = 'America/New_York';
  returnToApp();
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(sent()).toEqual(['Europe/London', 'America/New_York']);
});
