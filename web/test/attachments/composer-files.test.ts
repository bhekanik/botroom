import { ComposerFiles, type FileRequest, type FileScope } from '@/data/composer-files';

type Result = Awaited<ReturnType<FileRequest>>;

function setup() {
  const saved = new Map<string, string>();
  const calls: { path: string; init: Parameters<FileRequest>[1] }[] = [];
  let next = 0;
  let settle: (value: Result) => void = () => {};
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
  };
  const request: FileRequest = (path, init) => {
    calls.push({ path, init });
    return init.body
      ? new Promise<Result>((resolve) => {
          settle = resolve;
        })
      : Promise.resolve({ status: 'deleted' });
  };
  const manager = new ComposerFiles({ storage, request, changed() {}, uuid: () => `id-${++next}` });
  manager.session('account-a');
  return { manager, storage, saved, calls, resolve: (value: Result) => settle(value) };
}

const file = (name: string, type: string, content = 'x') => new File([content], name, { type });
const a: FileScope = { context: 'account-a', chatId: 'chat-a', botId: 'bot-a' };
const b: FileScope = { ...a, chatId: 'chat-b' };

test('async upload keeps original conversation ownership across draft switches and preserves literal filenames', async () => {
  const f = setup();
  const leaky = Object.assign(file('<script>.png', 'image/png', 'NEVER_SERIALIZE_FILE_BYTES'), {
    bytes: 'NEVER_SERIALIZE_FILE_BYTES',
  });
  const pending = f.manager.add(a, [leaky]);
  f.manager.text(b.chatId, 'New conversation draft');
  f.resolve({ status: 'ready' });
  await pending;
  expect(f.manager.draft(a.chatId).files[0]!.status).toBe('ready');
  expect(f.manager.draft(b.chatId).files).toHaveLength(0);
  expect(f.manager.draft(a.chatId).files[0]!.name).toBe('<script>.png');
  expect(f.calls[0]!.path).toMatch(/\/chats\/chat-a\/attachments\?operationId=/);
  expect(f.calls[0]!.path).toContain(`name=${encodeURIComponent('<script>.png')}`);
  expect([...f.saved.values()].join('')).not.toMatch(/NEVER_SERIALIZE_FILE_BYTES/);
});

test('cancel-before-upload response cannot resurrect a removed file; late success stays in original scope', async () => {
  const f = setup();
  const pending = f.manager.add(a, [file('photo.png', 'image/png')]);
  const item = f.manager.draft(a.chatId).files[0]!;
  await f.manager.remove(a, item);
  expect(f.calls[0]!.init.signal!.aborted).toBe(true);
  f.resolve({ status: 'ready' });
  await pending;
  expect(f.manager.draft(a.chatId).files).toHaveLength(0);
  expect(f.calls[1]!.path).toMatch(/\/chats\/chat-a\/attachments\/id-1\/delete$/);
});

test('removing a file prevents duplicate requests and sends until the result is known', async () => {
  const f = setup();
  const upload = f.manager.add(a, [file('notes.txt', 'text/plain')]);
  f.resolve({ status: 'ready' });
  await upload;
  const item = f.manager.files(a.chatId)[0]!;
  const remove = vi.spyOn(f.manager, 'request').mockRejectedValueOnce(new Error('Try again'));
  const failed = f.manager.remove(a, item);
  expect(item.removing).toBe(true);
  expect(() => f.manager.prepare(a, 'Send this')).toThrow(/Wait for processing/);
  const duplicate = f.manager.remove(a, item);
  await expect(failed).rejects.toThrow('Try again');
  await duplicate;
  expect(remove).toHaveBeenCalledTimes(1);
  expect(item.removing).toBe(false);
  expect(f.manager.files(a.chatId)).toEqual([item]);
  await f.manager.remove(a, item);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(f.manager.prepare(a, 'Send this').attachmentIds).toEqual([]);
});

test('send retry preserves request ID and exact files through reload; text/set changes get a new request', async () => {
  const f = setup();
  const pending = f.manager.add(a, [file('n.txt', 'text/plain')]);
  f.resolve({ status: 'ready' });
  await pending;
  const first = f.manager.prepare(a, 'Question');
  expect(f.manager.prepare(a, 'Question').requestId).toBe(first.requestId);
  const restored = new ComposerFiles({
    storage: f.storage,
    request: async () => ({}),
    changed() {},
    uuid: () => 'new-id',
  });
  restored.session(a.context);
  const retried = restored.prepare(a, 'Question');
  expect(retried.requestId).toBe(first.requestId);
  expect(retried.attachmentIds).toEqual(first.attachmentIds);
  expect(restored.prepare(a, 'Changed question').requestId).not.toBe(first.requestId);
  expect(restored.draft(a.chatId).files[0]!.file).toBeUndefined();
});

test('source send completion does not clear another chat or newly added files', async () => {
  const f = setup();
  f.manager.text(a.chatId, 'A');
  f.manager.text(b.chatId, 'B');
  const input = f.manager.prepare(a, 'A');
  const upload = f.manager.add(a, [file('new.txt', 'text/plain')]);
  f.resolve({ status: 'ready' });
  await upload;
  f.manager.sent(a, input);
  expect(f.manager.draft(b.chatId).text).toBe('B');
  expect(f.manager.draft(a.chatId).files).toHaveLength(1);
});

test('account change aborts uploads and drops old draft references; forged local metadata grants no file bytes', async () => {
  const f = setup();
  const pending = f.manager.add(a, [file('photo.png', 'image/png')]);
  f.manager.session('account-b');
  f.resolve({ status: 'ready' });
  await pending;
  expect(f.calls[0]!.init.signal!.aborted).toBe(true);
  expect(f.manager.draft(a.chatId).files).toHaveLength(0);
  expect(() => f.manager.prepare(a, 'Old account')).toThrow(/session changed/);
});

test('multiple added files upload sequentially and removing a queued file skips its upload', async () => {
  const saved = new Map<string, string>();
  const resolvers: ((value: Result) => void)[] = [];
  const calls: { path: string; init: Parameters<FileRequest>[1] }[] = [];
  let next = 0;
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
  };
  const request: FileRequest = (path, init) => {
    calls.push({ path, init });
    return init.body
      ? new Promise<Result>((resolve) => {
          resolvers.push(resolve);
        })
      : Promise.resolve({ status: 'deleted' });
  };
  const manager = new ComposerFiles({ storage, request, changed() {}, uuid: () => `id-${++next}` });
  manager.session('account-a');

  const batch = manager.add(a, [
    file('first.png', 'image/png', '111'),
    file('second.jpg', 'image/jpeg', '222'),
    file('third.png', 'image/png', '333'),
  ]);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.path).toContain('name=first.png');

  const second = manager.draft(a.chatId).files[1]!;
  await manager.remove(a, second);
  expect(calls).toHaveLength(2);
  expect(calls[1]!.path).toMatch(/\/id-2\/delete$/);

  resolvers[0]!({ status: 'ready' });
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2]!.path).toContain('name=third.png');

  resolvers[1]!({ status: 'ready' });
  await batch;
  expect(manager.draft(a.chatId).files.map((item) => [item.name, item.status])).toEqual([
    ['first.png', 'ready'],
    ['third.png', 'ready'],
  ]);
});

test('unnamed jpeg defaults to .jpg, image/jpg normalizes, and oversized or empty photos fail before upload', async () => {
  const f = setup();
  const oversized = new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'huge.png', {
    type: 'image/png',
  });
  await expect(f.manager.add(a, [oversized])).rejects.toThrow('Photo exceeds 4 MiB.');
  await expect(
    f.manager.add(a, [new File([], 'empty.png', { type: 'image/png' })]),
  ).rejects.toThrow('The file is empty.');
  expect(f.calls).toHaveLength(0);
  expect(f.manager.draft(a.chatId).files).toHaveLength(0);

  const pending = f.manager.add(a, [new File(['jpg'], '', { type: 'image/jpg' })]);
  expect(f.calls).toHaveLength(1);
  expect(f.calls[0]!.path).toContain('name=pasted-photo.jpg');
  expect(f.calls[0]!.init.headers?.['content-type']).toBe('image/jpeg');
  f.resolve({ status: 'ready' });
  await pending;
});

test('a dismissed send is not raised again after a reload, and sending the same words again is the same request', () => {
  const f = setup();
  const first = f.manager.prepare(a, 'Question');
  f.manager.forget(a.chatId);
  const reload = () => {
    const next = new ComposerFiles({
      storage: f.storage,
      request: async () => ({}),
      changed() {},
      uuid: () => 'new-id',
    });
    next.session(a.context);
    return next;
  };
  const restored = reload();
  expect(restored.unsettledSend(a.chatId)).toBe(false);
  expect(restored.draft(a.chatId).text).toBe('Question');
  expect(restored.prepare(a, 'Question').requestId).toBe(first.requestId);
  expect(reload().unsettledSend(a.chatId)).toBe(true);
});

test('dismissing a send while it is being checked ends the check', async () => {
  const f = setup();
  f.manager.prepare(a, 'Question');
  let answer!: (fate: 'not_landed') => void;
  const check = f.manager.recover(a, () => new Promise((resolve) => (answer = resolve)));
  expect(f.manager.recovery(a.chatId)).toBe('checking');
  f.manager.forget(a.chatId);
  answer('not_landed');
  expect(await check).toBeNull();
  expect(f.manager.recovery(a.chatId)).toBeNull();
});

test('a file that failed can be removed when the server does not answer', async () => {
  const manager = new ComposerFiles({
    storage: { getItem: () => null, setItem() {} },
    request: async () => {
      throw new Error('Connection lost');
    },
    changed() {},
  });
  manager.session(a.context);
  await manager.add(a, [file('n.txt', 'text/plain')]);
  const [failed] = manager.files(a.chatId);
  expect(failed?.status).toBe('error');
  await manager.remove(a, failed!);
  expect(manager.files(a.chatId)).toHaveLength(0);
});
