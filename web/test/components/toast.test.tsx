import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { ToastProvider, useToast } from '@/components';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

function ToastButtons({ undo }: { undo: () => void }) {
  const toast = useToast();
  return (
    <>
      <button onClick={() => toast.show('Model changed', { label: 'Undo', run: undo })}>
        Change model
      </button>
      <button onClick={() => toast.show('Copied')}>Copy</button>
    </>
  );
}

function showToasts() {
  const undo = vi.fn();
  render(
    <ToastProvider>
      <ToastButtons undo={undo} />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Change model' }));
  return {
    undo,
    copy: () => fireEvent.click(screen.getByRole('button', { name: 'Copy' })),
  };
}

const pressF6 = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'F6' });

afterEach(() => vi.useRealTimers());

test('a later toast leaves the original six-second Undo deadline in place', async () => {
  vi.useFakeTimers();
  const { copy } = showToasts();
  await act(async () => vi.advanceTimersByTime(5000));
  copy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' }).disabled).toBe(false);

  await act(async () => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  expect(within(screen.getByRole('region')).getByText('Copied')).toBeTruthy();
});

test('new notices leave Undo available during its recovery window', async () => {
  vi.useFakeTimers();
  const { copy, undo } = showToasts();
  await act(async () => vi.advanceTimersByTime(4000));
  copy();
  copy();
  copy();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(undo).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('Undo keeps its remaining time while it has keyboard focus', async () => {
  vi.useFakeTimers();
  showToasts();
  await act(async () => vi.advanceTimersByTime(5000));
  pressF6();
  const action = screen.getByRole('button', { name: 'Undo' });
  expect(document.activeElement).toBe(action);

  await act(async () => vi.advanceTimersByTime(6000));
  expect(screen.getByRole('button', { name: 'Undo' })).toBe(action);
  act(() => screen.getByRole('button', { name: 'Copy' }).focus());
  await act(async () => vi.advanceTimersByTime(999));
  expect(screen.getByRole('button', { name: 'Undo' })).toBe(action);
  await act(async () => vi.advanceTimersByTime(1));
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('Undo pauses while hovered with mouse, ignores touch taps, and does not double-credit overlapping hover and focus', async () => {
  vi.useFakeTimers();
  showToasts();
  await act(async () => vi.advanceTimersByTime(5000));
  const toast = screen.getByRole('region');
  const action = screen.getByRole('button', { name: 'Undo' });
  fireEvent.pointerEnter(toast, { pointerType: 'mouse' });
  await act(async () => vi.advanceTimersByTime(4000));
  expect(screen.getByRole('button', { name: 'Undo' })).toBe(action);

  pressF6();
  expect(document.activeElement).toBe(action);
  fireEvent.pointerLeave(toast, { pointerType: 'mouse' });
  await act(async () => vi.advanceTimersByTime(3000));
  expect(screen.getByRole('button', { name: 'Undo' })).toBe(action);

  act(() => screen.getByRole('button', { name: 'Copy' }).focus());
  fireEvent.pointerEnter(toast, { pointerType: 'touch' });
  fireEvent.mouseEnter(toast);
  await act(async () => vi.advanceTimersByTime(999));
  expect(screen.getByRole('button', { name: 'Undo' })).toBe(action);
  await act(async () => vi.advanceTimersByTime(1));
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('F6 reaches Undo inside the open settings dialog', async () => {
  const undo = vi.fn();
  render(
    <ToastProvider>
      <Dialog open>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <ToastButtons undo={undo} />
        </DialogContent>
      </Dialog>
    </ToastProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Change model' }));
  const action = screen.getByRole('button', { name: 'Undo' });
  pressF6();
  expect(document.activeElement).toBe(action);
  fireEvent.click(action);
  expect(undo).toHaveBeenCalledTimes(1);
});

function Settings({ startOpen = true }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!startOpen && <button onClick={() => setOpen(true)}>Open settings</button>}
      <DialogContent>
        <DialogTitle>Settings</DialogTitle>
        <ToastButtons undo={() => {}} />
        <button onClick={() => setOpen(false)}>Done</button>
      </DialogContent>
    </Dialog>
  );
}

test('closing Settings keeps the rest of the paused Undo window', async () => {
  vi.useFakeTimers();
  render(
    <ToastProvider>
      <Settings />
    </ToastProvider>,
  );
  await act(async () => vi.advanceTimersByTime(0));
  fireEvent.click(screen.getByRole('button', { name: 'Change model' }));
  await act(async () => vi.advanceTimersByTime(5000));
  pressF6();
  const action = screen.getByRole('button', { name: 'Undo' });
  expect(document.activeElement).toBe(action);
  await act(async () => vi.advanceTimersByTime(10_000));
  expect(screen.getByRole('button', { name: 'Undo' })).toBe(action);
  const done = screen.getByRole('button', { name: 'Done' });
  act(() => done.focus());
  fireEvent.click(done);

  await act(async () => vi.advanceTimersByTime(999));
  expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  await act(async () => vi.advanceTimersByTime(1));
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('Escape on a focused notice closes the notice and leaves Settings open', async () => {
  render(
    <ToastProvider>
      <Settings />
    </ToastProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Change model' }));
  pressF6();
  const action = screen.getByRole('button', { name: 'Undo' });
  expect(document.activeElement).toBe(action);
  fireEvent.keyDown(action, { key: 'Escape' });
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
});

test('F6 reaches Undo from the outer dialog after Settings closes', async () => {
  render(
    <ToastProvider>
      <Dialog open>
        <DialogContent>
          <DialogTitle>Bot panel</DialogTitle>
          <Settings startOpen={false} />
          <ToastButtons undo={() => {}} />
        </DialogContent>
      </Dialog>
    </ToastProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Open settings' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Change model' }));
  const action = screen.getByRole('button', { name: 'Undo' });
  pressF6();
  expect(document.activeElement).toBe(action);
});

function BotPanel({ undo }: { undo: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open>
      <DialogContent>
        <DialogTitle>Bot panel</DialogTitle>
        <ToastButtons undo={undo} />
        <button onClick={() => setOpen(true)}>Open confirmation</button>
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogContent>
            <AlertDialogTitle>Delete bot?</AlertDialogTitle>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}

test('F6 reaches Undo while a nested confirmation is open', async () => {
  const undo = vi.fn();
  render(
    <ToastProvider>
      <BotPanel undo={undo} />
    </ToastProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Change model' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open confirmation' }));
  await screen.findByRole('alertdialog');
  pressF6();
  const action = screen.getByRole('button', { name: 'Undo' });
  expect(document.activeElement).toBe(action);
  fireEvent.click(action);
  expect(undo).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alertdialog')).toBeTruthy();
});
