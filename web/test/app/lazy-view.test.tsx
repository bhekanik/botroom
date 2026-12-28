import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, Suspense } from 'react';
import { lazyView } from '@/lib';

function Chat({ title }: { title: string }) {
  return <input aria-label={title} />;
}

test('a preloaded screen opens without showing a fallback', async () => {
  const load = vi.fn(async () => Chat);
  const { Component, preload } = lazyView(load);
  await Promise.all([preload(), preload()]);
  render(
    <Suspense fallback="Loading">
      <Component title="Message" />
    </Suspense>,
  );
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeInstanceOf(HTMLInputElement);
  expect(load).toHaveBeenCalledTimes(1);
});

test('a failed preload retries on open and a refresh preserves the draft and focus', async () => {
  const load = vi.fn(async () => Chat).mockRejectedValueOnce(new Error('Offline'));
  const { Component, preload } = lazyView(load);
  await preload();
  const chat = (title: string) => (
    <StrictMode>
      <Suspense fallback="Loading">
        <Component title={title} />
      </Suspense>
    </StrictMode>
  );
  const { rerender } = render(chat('Message'));
  const field = await screen.findByRole('textbox');
  field.focus();
  fireEvent.change(field, { target: { value: 'Check the train' } });
  await preload();
  rerender(chat('Message Travel'));
  expect(screen.getByRole('textbox', { name: 'Message Travel' })).toBe(field);
  expect(document.activeElement).toBe(field);
  expect(screen.getByDisplayValue('Check the train')).toBe(field);
  expect(load).toHaveBeenCalledTimes(2);
});
