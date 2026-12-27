import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { SearchSetupCard } from '@/web-search';
import { renderInRouter, snapshot, stubFetch, v1Error, workspaceValue } from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

test('the web search setup card can be put away for one request without hiding the next', async () => {
  stubFetch(() => v1Error('Busy', 503, 'unavailable'));
  const card = (id: string) => <SearchSetupCard key={id} id={id} />;
  const first = await renderInRouter(card('request-1'), workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  expect(screen.queryByRole('region', { name: 'Web search setup' })).toBeNull();
  first.unmount();
  const second = await renderInRouter(
    <>
      {card('request-1')}
      {card('request-2')}
    </>,
    workspaceValue(snapshot()),
  );
  expect(await screen.findAllByRole('button', { name: 'Not now' })).toHaveLength(1);
  second.unmount();
});
