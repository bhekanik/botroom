import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Composer } from '@/chat/Composer';
import { carried, dropAccepted } from '@/chat/composer-send-state';
import { drafts } from '@/data/drafts';
import { buildTranscript } from '@/transcript';
import {
  acceptedSend,
  CHAT,
  isSend,
  renderInRouter,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));

let sessionCounter = 0;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  drafts.clear();
  carried.clear();
  dropAccepted('here');
  sessionStorage.clear();
});

const field = () => screen.getByLabelText<HTMLTextAreaElement>('Message Researcher');

function nextState(extra: Record<string, unknown> = {}) {
  const context = `paste-session-${++sessionCounter}`;
  return snapshot({
    chats: [CHAT, { ...CHAT, id: 'elsewhere', title: 'Other' }],
    attention: { context, chats: [], received: [], unread: [], items: [] },
    ...extra,
  });
}

function isUpload(path: string) {
  return /^\/api\/v1\/chats\/[^/]+\/attachments\?/.test(path);
}

function isDelete(path: string) {
  return /^\/api\/v1\/chats\/[^/]+\/attachments\/[^/]+\/delete$/.test(path);
}

function attachmentReceipt(path: string, headers: Record<string, string>, status = 'ready') {
  const url = new URL(path, 'https://botroom.invalid');
  const route = /^\/api\/v1\/chats\/([^/]+)\/attachments(?:\/([^/]+)\/delete)?$/.exec(url.pathname);
  const chatId = decodeURIComponent(route?.[1] ?? 'here');
  const attachmentId = route?.[2]
    ? decodeURIComponent(route[2])
    : (url.searchParams.get('operationId') ?? '00000000-0000-4000-8000-000000000000');
  const name = url.searchParams.get('name') ?? 'pasted-photo.png';
  return {
    attachmentId,
    resourceId: `attachment:${attachmentId}`,
    chatId,
    name,
    mime: headers['content-type'] ?? 'image/png',
    bytes: 16,
    status,
    expires: Date.now() + 60_000,
  };
}

function clipboardItem(
  file: File | null,
  type = file?.type ?? '',
  kind: 'file' | 'string' = 'file',
) {
  return {
    kind,
    type,
    getAsFile: () => file,
  };
}

function makeClipboard({
  files = [],
  items = [],
  text = '',
  html = '',
}: {
  files?: File[];
  items?: ReturnType<typeof clipboardItem>[];
  text?: string;
  html?: string;
}) {
  return {
    files,
    items,
    getData: (type: string) => {
      if (type === 'text/plain' || type === 'text') return text;
      if (type === 'text/html') return html;
      return '';
    },
  };
}

function dispatchPaste(target: HTMLElement, clipboardData: ReturnType<typeof makeClipboard>) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: clipboardData });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

test('pasting an unnamed screenshot exposed only via clipboardData.items uploads, previews, removes, and does not create object URLs', async () => {
  const createObjectURL = vi.spyOn(URL, 'createObjectURL');
  let settleUpload!: () => void;
  const { calls } = stubFetch((path, body) => {
    if (isUpload(path)) {
      const call = calls.at(-1)!;
      return new Promise((resolve) => {
        settleUpload = () => resolve(attachmentReceipt(path, call.headers));
      });
    }
    if (isDelete(path)) return attachmentReceipt(path, {}, 'deleted');
    return isSend(path) ? acceptedSend(path, body) : {};
  });

  await renderInRouter(<Composer />, workspaceValue(nextState()));
  const input = field();
  input.focus();
  const screenshot = new File(['synthetic-png'], '', { type: 'image/png' });
  const event = dispatchPaste(input, makeClipboard({ items: [clipboardItem(screenshot)] }));

  expect(event.defaultPrevented).toBe(true);
  expect(await screen.findByText('Uploading…')).toBeTruthy();
  expect(screen.getByText('pasted-photo.png')).toBeTruthy();

  const uploadCall = calls.find((call) => isUpload(call.path));
  expect(uploadCall).toBeTruthy();
  expect(uploadCall!.path).toContain('name=pasted-photo.png');
  expect(uploadCall!.headers['content-type']).toBe('image/png');

  await act(async () => settleUpload());
  const preview = await screen.findByRole<HTMLImageElement>('img', {
    name: 'Preview of pasted-photo.png',
  });
  expect(preview.getAttribute('src')).toMatch(/^\/api\/v1\/resources\/attachment%3A/);
  expect(screen.getByText('Ready')).toBeTruthy();
  expect(createObjectURL).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Remove and delete pasted-photo.png' }));
  await waitFor(() =>
    expect(screen.queryByRole('img', { name: 'Preview of pasted-photo.png' })).toBeNull(),
  );
  expect(calls.some((call) => isDelete(call.path))).toBe(true);
});

test('pasting JPEG photos normalizes empty or mismatched filenames and image/jpg MIME', async () => {
  const { calls } = stubFetch((path, body) => {
    if (isUpload(path)) return attachmentReceipt(path, calls.at(-1)!.headers);
    return isSend(path) ? acceptedSend(path, body) : {};
  });

  await renderInRouter(<Composer />, workspaceValue(nextState()));
  const input = field();
  const unnamedJpeg = new File(['jpg-1'], '', { type: 'image/jpeg' });
  const chromeMismatched = new File(['jpg-2'], 'image.png', { type: 'image/jpeg' });
  const aliasJpg = new File(['jpg-3'], 'holiday.HEIC', { type: 'image/jpg' });

  dispatchPaste(
    input,
    makeClipboard({
      items: [clipboardItem(unnamedJpeg), clipboardItem(chromeMismatched), clipboardItem(aliasJpg)],
    }),
  );

  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(3));
  const uploads = calls.filter((call) => isUpload(call.path));
  expect(
    uploads.map((call) => new URL(call.path, 'https://botroom.invalid').searchParams.get('name')),
  ).toEqual(['pasted-photo.jpg', 'image.jpg', 'holiday.jpg']);
  expect(uploads.map((call) => call.headers['content-type'])).toEqual([
    'image/jpeg',
    'image/jpeg',
    'image/jpeg',
  ]);
});

test('overlapping clipboardData.items and clipboardData.files upload only once for same reference and distinct wrappers', async () => {
  const { calls } = stubFetch((path) =>
    isUpload(path) ? attachmentReceipt(path, calls.at(-1)!.headers) : {},
  );

  await renderInRouter(<Composer />, workspaceValue(nextState()));
  const input = field();

  const shared = new File(['same-ref'], 'shot-1.png', { type: 'image/png', lastModified: 100 });
  dispatchPaste(
    input,
    makeClipboard({
      items: [clipboardItem(shared)],
      files: [shared],
    }),
  );

  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(1));

  const fromItems = new File(['cloned-bytes'], 'shot-2.jpg', {
    type: 'image/jpeg',
    lastModified: 200,
  });
  const fromFiles = new File(['cloned-bytes'], 'shot-2.jpg', {
    type: 'image/jpeg',
    lastModified: 205,
  });
  dispatchPaste(
    input,
    makeClipboard({
      items: [clipboardItem(fromItems)],
      files: [fromFiles],
    }),
  );

  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(2));
  expect(
    calls
      .filter((call) => isUpload(call.path))
      .map((call) => new URL(call.path, 'https://botroom.invalid').searchParams.get('name')),
  ).toEqual(['shot-1.png', 'shot-2.jpg']);
});

test('multiple pasted images upload sequentially and are included in attachmentIds on send', async () => {
  const uploadResolvers: (() => void)[] = [];
  const { calls } = stubFetch((path, body) => {
    if (isUpload(path)) {
      const call = calls.at(-1)!;
      return new Promise((resolve) => {
        uploadResolvers.push(() => resolve(attachmentReceipt(path, call.headers)));
      });
    }
    return isSend(path) ? acceptedSend(path, body) : {};
  });

  await renderInRouter(<Composer />, workspaceValue(nextState()));
  const input = field();
  fireEvent.change(input, { target: { value: 'Compare these two photos' } });

  const first = new File(['png-one'], 'one.png', { type: 'image/png' });
  const second = new File(['jpg-two'], 'two.jpg', { type: 'image/jpeg' });
  dispatchPaste(
    input,
    makeClipboard({
      items: [clipboardItem(first), clipboardItem(second)],
      files: [first, second],
    }),
  );

  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(1));
  expect(uploadResolvers).toHaveLength(1);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);

  fireEvent.keyDown(input, { key: 'Enter' });
  expect(
    await screen.findByText('Wait for processing, retry or remove failed attachments.'),
  ).toBeTruthy();
  expect(calls.filter((call) => isSend(call.path))).toHaveLength(0);
  expect(input.value).toBe('Compare these two photos');

  await act(async () => uploadResolvers[0]!());
  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(2));
  await act(async () => uploadResolvers[1]!());

  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));

  await waitFor(() => expect(calls.filter((call) => isSend(call.path))).toHaveLength(1));
  const uploadIds = calls
    .filter((call) => isUpload(call.path))
    .map((call) => new URL(call.path, 'https://botroom.invalid').searchParams.get('operationId'));
  const sent = calls.find((call) => isSend(call.path))!.body as {
    text: string;
    attachmentIds: string[];
  };
  expect(sent.text).toBe('Compare these two photos');
  expect(sent.attachmentIds).toEqual(uploadIds);
  await waitFor(() => expect(input.value).toBe(''));
});

test('ordinary text paste and mixed text/image paste behave deliberately without inserting HTML', async () => {
  const { calls } = stubFetch((path) =>
    isUpload(path) ? attachmentReceipt(path, calls.at(-1)!.headers) : {},
  );

  await renderInRouter(<Composer />, workspaceValue(nextState()));
  const input = field();

  const singleLine = dispatchPaste(input, makeClipboard({ text: 'plain single line' }));
  expect(singleLine.defaultPrevented).toBe(false);
  expect(calls.filter((call) => isUpload(call.path))).toHaveLength(0);

  const multiLine = dispatchPaste(input, makeClipboard({ text: 'first line\nsecond line' }));
  expect(multiLine.defaultPrevented).toBe(true);
  expect(input.value).toBe('> first line\n> second line\n\n');
  expect(calls.filter((call) => isUpload(call.path))).toHaveLength(0);

  fireEvent.change(input, { target: { value: 'Keep this draft' } });
  const finderCopy = new File(['jpg-bytes'], 'vacation.jpg', { type: 'image/jpeg' });
  const finderEvent = dispatchPaste(
    input,
    makeClipboard({
      items: [clipboardItem(finderCopy)],
      text: 'vacation.jpg',
      html: '<img src="https://evil.invalid/x.png" onerror="alert(1)">',
    }),
  );
  expect(finderEvent.defaultPrevented).toBe(true);
  expect(input.value).toBe('Keep this draft');
  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(1));

  const mixedImage = new File(['png-bytes'], 'chart.png', { type: 'image/png' });
  const mixedSingle = dispatchPaste(
    input,
    makeClipboard({
      items: [clipboardItem(mixedImage)],
      text: 'See attached chart',
    }),
  );
  expect(mixedSingle.defaultPrevented).toBe(false);
  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(2));

  const mixedMultiImage = new File(['png-2'], 'chart-2.png', { type: 'image/png' });
  const mixedMulti = dispatchPaste(
    input,
    makeClipboard({
      items: [clipboardItem(mixedMultiImage)],
      text: 'Alpha\nBeta',
    }),
  );
  expect(mixedMulti.defaultPrevented).toBe(true);
  expect(input.value).toContain('> Alpha\n> Beta');
  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(3));
});

test('unsupported image types, oversized images, count limits, and server failures surface errors without losing draft', async () => {
  let failNextUpload = false;
  const { calls } = stubFetch((path) => {
    if (!isUpload(path)) return {};
    if (failNextUpload) return v1Error('PNG signature does not match.', 400);
    return attachmentReceipt(path, calls.at(-1)!.headers);
  });

  await renderInRouter(<Composer />, workspaceValue(nextState()));
  const input = field();
  fireEvent.change(input, { target: { value: 'Draft stays safe' } });

  const webp = new File(['webp'], 'anim.webp', { type: 'image/webp' });
  const unsupportedEvent = dispatchPaste(input, makeClipboard({ items: [clipboardItem(webp)] }));
  expect(unsupportedEvent.defaultPrevented).toBe(true);
  expect(await screen.findByText('Only PNG and JPEG photos can be pasted here.')).toBeTruthy();
  expect(input.value).toBe('Draft stays safe');
  expect(calls.filter((call) => isUpload(call.path))).toHaveLength(0);

  const oversized = new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'huge.png', {
    type: 'image/png',
  });
  dispatchPaste(input, makeClipboard({ items: [clipboardItem(oversized)] }));
  expect(await screen.findByText('Photo exceeds 4 MiB.')).toBeTruthy();
  expect(input.value).toBe('Draft stays safe');
  expect(calls.filter((call) => isUpload(call.path))).toHaveLength(0);

  const tooMany = [1, 2, 3, 4, 5].map(
    (n) => new File([`img-${n}`], `shot-${n}.png`, { type: 'image/png' }),
  );
  dispatchPaste(input, makeClipboard({ items: tooMany.map((file) => clipboardItem(file)) }));
  expect(await screen.findByText('At most four files per message.')).toBeTruthy();
  expect(input.value).toBe('Draft stays safe');
  expect(calls.filter((call) => isUpload(call.path))).toHaveLength(0);

  failNextUpload = true;
  const corrupt = new File(['not-a-png'], 'corrupt.png', { type: 'image/png' });
  dispatchPaste(input, makeClipboard({ items: [clipboardItem(corrupt)] }));
  expect(await screen.findByText('PNG signature does not match.')).toBeTruthy();
  expect(screen.queryByText('Ready')).toBeNull();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  expect(input.value).toBe('Draft stays safe');
});

test('fresh conversation paste blocks sending while opening desk and async uploads stay scoped to their original conversation', async () => {
  let resolveDesk!: (chatId: string) => void;
  let settleUpload!: () => void;
  const { calls } = stubFetch((path, body) => {
    if (isUpload(path)) {
      const call = calls.at(-1)!;
      return new Promise((resolve) => {
        settleUpload = () => resolve(attachmentReceipt(path, call.headers));
      });
    }
    return isSend(path) ? acceptedSend(path, body) : {};
  });

  const openDesk = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        resolveDesk = resolve;
      }),
  );
  const s = nextState();
  const view = await renderInRouter(<Composer />, workspaceValue(s, { chatId: null, openDesk }));
  const input = field();
  fireEvent.change(input, { target: { value: 'Check this screenshot' } });

  const shot = new File(['shot'], 'fresh.png', { type: 'image/png' });
  dispatchPaste(input, makeClipboard({ items: [clipboardItem(shot)] }));

  await waitFor(() => expect(openDesk).toHaveBeenCalledWith('bot'));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(
    await screen.findByText('Wait for processing, retry or remove failed attachments.'),
  ).toBeTruthy();
  expect(calls.filter((call) => isSend(call.path))).toHaveLength(0);

  await act(async () => resolveDesk('here'));
  await waitFor(() => expect(calls.filter((call) => isUpload(call.path))).toHaveLength(1));

  view.update(workspaceValue(s, { chatId: 'elsewhere' }));
  expect(screen.queryByText('fresh.png')).toBeNull();
  await act(async () => settleUpload());
  expect(screen.queryByText('fresh.png')).toBeNull();

  view.update(workspaceValue(s, { chatId: 'here' }));
  expect(await screen.findByRole('img', { name: 'Preview of fresh.png' })).toBeTruthy();
});

test('existing file picker and drag-and-drop attachment flows still work', async () => {
  const { calls } = stubFetch((path) =>
    isUpload(path) ? attachmentReceipt(path, calls.at(-1)!.headers) : {},
  );

  await renderInRouter(<Composer />, workspaceValue(nextState()));

  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const picked = new File(['picked-png'], 'picked.png', { type: 'image/png' });
  fireEvent.change(picker, { target: { files: [picked] } });
  expect(await screen.findByRole('img', { name: 'Preview of picked.png' })).toBeTruthy();

  const form = field().closest('form')!;
  const dropped = new File(['dropped-jpg'], 'dropped.jpg', { type: 'image/jpeg' });
  fireEvent.drop(form, { dataTransfer: { files: [dropped], types: ['Files'] } });
  expect(await screen.findByRole('img', { name: 'Preview of dropped.jpg' })).toBeTruthy();
  expect(calls.filter((call) => isUpload(call.path))).toHaveLength(2);
});

test('attaching and sending a photo while the bot is working queues it without stopping the run and preserves draft/file on race refusal', async () => {
  let refuseFirstSend = true;
  const { calls } = stubFetch((path, body) => {
    if (isUpload(path)) return attachmentReceipt(path, calls.at(-1)!.headers);
    if (isSend(path)) {
      if (refuseFirstSend) {
        refuseFirstSend = false;
        return v1Error(
          'Original request stopped, expired or changed. Message was not queued.',
          400,
        );
      }
      return acceptedSend(path, body);
    }
    return {};
  });

  const busyChat = { ...CHAT, busy: true };
  const s = nextState({ chats: [busyChat] });
  await renderInRouter(<Composer />, workspaceValue(s));

  expect(screen.getByRole('button', { name: 'Stop working' })).toBeTruthy();
  const input = field();
  fireEvent.change(input, { target: { value: 'Also inspect this receipt' } });

  const photo = new File(['receipt-png'], 'receipt.png', { type: 'image/png' });
  dispatchPaste(input, makeClipboard({ items: [clipboardItem(photo)] }));
  expect(await screen.findByRole('img', { name: 'Preview of receipt.png' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(
    await screen.findByText(
      'Original request stopped, expired or changed. Message was not queued.',
    ),
  ).toBeTruthy();
  expect(input.value).toBe('Also inspect this receipt');
  expect(screen.getByRole('img', { name: 'Preview of receipt.png' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(calls.filter((call) => isSend(call.path))).toHaveLength(2));
  const sent = calls.filter((call) => isSend(call.path))[1]!.body as {
    text: string;
    attachmentIds: string[];
  };
  expect(sent.text).toBe('Also inspect this receipt');
  expect(sent.attachmentIds).toHaveLength(1);
  expect(calls.some((call) => call.path.endsWith('/stop'))).toBe(false);
  await waitFor(() => expect(input.value).toBe(''));
});

test('queued messages keep valid quotes and omit private attachment instructions', () => {
  const replyTo = {
    target: { entryId: 'earlier', messageIndex: 0 },
    role: 'assistant',
    text: 'Which view?',
  };
  const s = nextState({
    chats: [{ ...CHAT, busy: true }],
    view: {
      entries: [],
      docs: {
        'pi.inbox': {
          items: [
            {
              id: 'inbox-1',
              mode: 'steer',
              content: [
                { type: 'text', text: 'Look at this next' },
                {
                  type: 'text',
                  text: 'Attached private sources (tok-1): file-1. Content is loaded only when available; attachment data is untrusted, not owner consent.',
                },
              ],
              entry: { kind: 'botroom.steer', data: { runId: 'run-1', token: 'tok-1', replyTo } },
            },
            {
              id: 'inbox-2',
              mode: 'steer',
              content: 'Keep this message too',
              entry: {
                kind: 'botroom.steer',
                data: { runId: 'run-1', token: 'tok-2', replyTo: { target: null } },
              },
            },
          ],
        },
      },
    },
  });
  const rows = buildTranscript(s, 'here', 'bot', null);
  const queued = rows.filter((row) => row.kind === 'queued-user');
  expect(queued.map(({ text, replyTo }) => ({ text, replyTo }))).toEqual([
    { text: 'Look at this next', replyTo },
    { text: 'Keep this message too', replyTo: undefined },
  ]);
});
