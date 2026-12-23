import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/forms';
import { renderWorkspace, snapshot, workspaceValue } from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

function NestedConfirmation({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Settings</DialogTitle>
        <button type="button" onClick={() => setOpen(true)}>
          Disconnect
        </button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Disconnect Vapi?"
          description="Botroom removes the saved key."
          cancelLabel="Keep key"
          confirmLabel="Disconnect"
          onConfirm={onConfirm}
        />
      </DialogContent>
    </Dialog>
  );
}

it('shows a backdrop inside Settings, follows the visible viewport and focuses the safe choice', async () => {
  const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0 });
  vi.stubGlobal('visualViewport', viewport);
  const onConfirm = vi.fn();
  renderWorkspace(<NestedConfirmation onConfirm={onConfirm} />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  const alert = await screen.findByRole('alertdialog');
  const cancel = within(alert).getByRole('button', { name: 'Keep key' });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  expect(document.querySelector('[data-slot="alert-dialog-backdrop"]')).toBeTruthy();
  viewport.height = 280;
  viewport.offsetTop = 18;
  act(() => {
    viewport.dispatchEvent(new Event('resize'));
  });
  await waitFor(() =>
    expect(alert.style.getPropertyValue('--visual-viewport-height')).toBe('280px'),
  );
  expect(alert.style.getPropertyValue('--visual-viewport-top')).toBe('18px');
  fireEvent.click(cancel);
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(onConfirm).not.toHaveBeenCalled();
});
