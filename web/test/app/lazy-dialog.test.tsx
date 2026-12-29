import { act, fireEvent, render, screen } from '@testing-library/react';
import { lazyDialog } from '@/lib';

test('Escape cancels a slow first open without losing the next request', async () => {
  const Layer = ({ open }: { open: boolean }) => (open ? <div role="dialog">Files</div> : null);
  let resolve!: (value: typeof Layer) => void;
  const pending = new Promise<typeof Layer>((done) => {
    resolve = done;
  });
  const { Component } = lazyDialog(() => pending);
  const change = vi.fn();
  const layer = (open: boolean) => <Component open={open} onOpenChange={change} />;
  const { rerender } = render(layer(false));
  rerender(layer(true));
  fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(change).toHaveBeenCalledWith(false);
  rerender(layer(false));
  await act(async () => {
    resolve(Layer);
    await pending;
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(layer(true));
  expect((await screen.findByRole('dialog')).textContent).toBe('Files');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(change).toHaveBeenCalledTimes(1);
});
