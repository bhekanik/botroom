import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ComputerFileCard } from '@/chat/ComputerFileCard';
import { FilesDialog } from '@/chat/FilesDialog';
import { CHAT, renderWorkspace, snapshot, workspaceValue } from '../workspace/harness';

const file = {
  id: 'one',
  name: 'Itinerary.PDF',
  bytes: 50,
  created: 11,
  jobId: 'saved:computer:one',
};

afterEach(() => vi.unstubAllGlobals());

test('a private PDF offers a preview without reading the file until opened', async () => {
  const read = vi.fn(async () => new Response('This is not a PDF.'));
  vi.stubGlobal('fetch', read);
  render(<ComputerFileCard file={file} />);
  expect(screen.queryByText('Outside content')).toBeNull();
  expect(screen.getByText('Only you')).toBeTruthy();
  const url = '/api/v1/resources/artifact%3Aone/content';
  expect(screen.getByRole('link').getAttribute('href')).toBe(url);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'View PDF: Itinerary.PDF' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect((await dialog.findByRole('alert')).textContent).toContain('Couldn’t preview');
  expect(read).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ mode: 'same-origin', cache: 'no-store' }),
  );
  expect(dialog.getByRole('link').getAttribute('href')).toBe(url);
  expect(document.querySelector('iframe, embed, object')).toBeNull();
});

test('other files keep their downloads without a generic source warning', () => {
  render(<ComputerFileCard file={{ ...file, name: 'Itinerary.pdf.html' }} />);
  expect(screen.queryByRole('button', { name: /View PDF/ })).toBeNull();
  expect(screen.queryByText('Outside content')).toBeNull();
  expect(screen.getByRole('link').getAttribute('download')).toBe('Itinerary.pdf.html');
});

test('the file list previews live uploads by type and leaves deleted files unavailable', async () => {
  const attached = { chatId: CHAT.id, name: 'Travel plan', mime: 'application/pdf' };
  const state = snapshot({
    attachments: [
      { ...attached, id: 'one', status: 'linked' },
      { ...attached, id: 'two', status: 'ready', name: 'Return.pdf', mime: null },
      { ...attached, id: 'old', status: 'deleted', name: 'Old.pdf' },
    ],
  });
  const read = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', read);
  renderWorkspace(
    <FilesDialog open onOpenChange={vi.fn()} limits="Four files" />,
    workspaceValue(state),
  );
  expect(screen.getAllByRole('button', { name: /View PDF/ })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'View PDF: Old.pdf' })).toBeNull();
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'View PDF: Travel plan' }));
  const preview = within(await screen.findByRole('dialog', { name: 'Travel plan' }));
  expect(await preview.findByRole('alert')).toBeTruthy();
  expect(preview.getByRole('link').getAttribute('href')).toBe(
    '/api/v1/resources/attachment%3Aone/content',
  );
  fireEvent.click(preview.getByRole('button', { name: 'Close' }));
  expect(await screen.findByRole('button', { name: 'View PDF: Return.pdf' })).toBeTruthy();
});
